import { ChevronDown, ChevronUp, Loader2, RefreshCw, X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  getSharedWebAutoUpdater,
  subscribeWebAutoUpdater,
  type WebUpdateState,
} from "../lib/webAutoUpdater";

export function WebAutoUpdateBanner() {
  const [state, setState] = useState<WebUpdateState>(() => getSharedWebAutoUpdater().getState());
  const [collapsed, setCollapsed] = useState(false);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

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
  const bannerKey = `${state.status}:${state.latestBuildId ?? ""}`;

  useEffect(() => {
    if (dismissedKey && dismissedKey !== bannerKey) {
      setDismissedKey(null);
      setCollapsed(false);
    }
  }, [bannerKey, dismissedKey]);

  if (!visible || dismissedKey === bannerKey) return null;

  const title =
    state.status === "updating"
      ? "Обновление приложения…"
      : state.status === "deferred"
        ? "Доступна новая версия"
        : "Доступно обновление";
  const body =
    state.status === "updating"
      ? "Очищаем кэш и перезагружаем страницу с новыми данными."
      : state.status === "deferred"
        ? "Обновление применится автоматически после завершения звонка."
        : "Нажмите «Обновить», чтобы очистить кэш и загрузить новую версию.";

  const controls = (
    <div className="flex shrink-0 items-center gap-0.5">
      <button
        type="button"
        data-testid="web-autoupdate-collapse-btn"
        aria-expanded={!collapsed}
        aria-label={collapsed ? "Развернуть уведомление" : "Свернуть уведомление"}
        title={collapsed ? "Развернуть" : "Свернуть"}
        onClick={() => setCollapsed((prev) => !prev)}
        className="rounded-full p-1 text-slate-400 transition hover:bg-white/10 hover:text-white cursor-pointer"
      >
        {collapsed ? (
          <ChevronDown className="h-3.5 w-3.5" />
        ) : (
          <ChevronUp className="h-3.5 w-3.5" />
        )}
      </button>
      <button
        type="button"
        data-testid="web-autoupdate-dismiss-btn"
        aria-label="Закрыть уведомление"
        title="Закрыть"
        onClick={() => setDismissedKey(bannerKey)}
        className="rounded-full p-1 text-slate-400 transition hover:bg-white/10 hover:text-white cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="web-autoupdate-banner"
      data-update-status={state.status}
      data-collapsed={collapsed ? "true" : "false"}
      className="pointer-events-none fixed top-14 right-4 z-[120] w-[min(calc(100vw-2rem),22rem)]"
    >
      {collapsed ? (
        <div className="pointer-events-auto flex items-center gap-2 rounded-2xl border border-sky-500/40 bg-surface/95 px-3 py-2 text-slate-100 shadow-xl backdrop-blur-md">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sky-500/15 text-sky-400">
            {state.status === "updating" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
          </div>
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-white hover:text-sky-300 transition cursor-pointer"
          >
            {title}
          </button>
          {controls}
        </div>
      ) : (
        <div className="pointer-events-auto flex items-start gap-3 rounded-2xl border border-sky-500/40 bg-surface/95 px-3.5 py-2.5 text-slate-100 shadow-2xl backdrop-blur-md">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sky-500/15 text-sky-400">
            {state.status === "updating" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <div className="text-xs font-semibold text-white">{title}</div>
              {controls}
            </div>
            <div className="mt-0.5 text-[11px] leading-snug text-slate-300">{body}</div>
            {state.status === "loop_blocked" && (
              <div className="mt-2">
                <button
                  type="button"
                  data-testid="web-autoupdate-apply-btn"
                  onClick={() => {
                    void getSharedWebAutoUpdater().applyUpdateNow({
                      immediate: true,
                      bypassLoopGuard: true,
                      bypassBusy: true,
                    });
                  }}
                  className="shrink-0 rounded-xl bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-400 cursor-pointer"
                >
                  Обновить
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
