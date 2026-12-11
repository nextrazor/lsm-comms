import { useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import {
  getSharedWebAutoUpdater,
  subscribeWebAutoUpdater,
  type WebUpdateState,
} from "../lib/webAutoUpdater";

export function WebAutoUpdateBanner() {
  const [state, setState] = useState<WebUpdateState>(() => getSharedWebAutoUpdater().getState());

  useEffect(() => {
    const updater = getSharedWebAutoUpdater();
    const unsub = subscribeWebAutoUpdater(setState);
    updater.start();
    return () => {
      unsub();
      updater.stop();
    };
  }, []);

  if (
    state.status !== "updating" &&
    state.status !== "deferred" &&
    state.status !== "loop_blocked"
  ) {
    return null;
  }

  const handleManualReload = () => {
    void getSharedWebAutoUpdater().applyUpdateNow({
      immediate: true,
      bypassLoopGuard: true,
    });
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="web-autoupdate-banner"
      data-update-status={state.status}
      className="pointer-events-none fixed left-1/2 top-3 z-[120] w-[min(calc(100vw-1.5rem),28rem)] -translate-x-1/2"
    >
      <div className="pointer-events-auto flex items-center gap-3 rounded-2xl border border-sky-500/40 bg-[#17212b]/95 px-4 py-2.5 text-slate-100 shadow-2xl backdrop-blur-md">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sky-500/15 text-sky-400">
          {state.status === "updating" ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <RefreshCw className="h-4 w-4" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-white">
            {state.status === "updating"
              ? "Обновление приложения…"
              : state.status === "deferred"
                ? "Доступна новая версия"
                : "Доступно обновление"}
          </div>
          <div className="mt-0.5 text-[11px] leading-snug text-slate-300">
            {state.status === "updating"
              ? "Очищаем кэш и перезагружаем страницу с новыми данными."
              : state.status === "deferred"
                ? "Обновление применится автоматически после завершения звонка."
                : "Нажмите «Обновить», чтобы очистить кэш и загрузить новую версию."}
          </div>
        </div>
        {state.status !== "updating" && (
          <button
            type="button"
            data-testid="web-autoupdate-apply-btn"
            onClick={handleManualReload}
            className="shrink-0 rounded-xl bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-400 cursor-pointer"
          >
            Обновить
          </button>
        )}
      </div>
    </div>
  );
}
