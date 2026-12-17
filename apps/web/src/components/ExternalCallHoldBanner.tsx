import { describeExternalCallHoldReason, type ExternalCallHoldState } from "@lsm/shared/client";
import { Loader2, PhoneForwarded, RefreshCw } from "lucide-react";

export function ExternalCallHoldBanner({
  state,
  resuming = false,
  onResume,
}: {
  state: ExternalCallHoldState;
  resuming?: boolean;
  onResume: () => void;
}) {
  if (!state.active) return null;
  return (
    <div
      data-testid="external-call-hold-banner"
      role="status"
      className="mx-3 mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/15 px-3 py-2 text-xs text-amber-100 shadow-lg backdrop-blur-md"
    >
      <div className="flex min-w-0 items-center gap-2">
        <PhoneForwarded className="h-4 w-4 shrink-0 text-amber-300" />
        <div className="min-w-0">
          <div className="font-semibold text-amber-100">Конференция на удержании</div>
          <div className="truncate text-[11px] text-amber-200/90">
            {describeExternalCallHoldReason(state.reason)} — соединение сохранено
          </div>
        </div>
      </div>
      <button
        type="button"
        data-testid="external-call-resume-btn"
        disabled={resuming}
        onClick={onResume}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-amber-400 disabled:opacity-60"
      >
        {resuming ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <RefreshCw className="h-3.5 w-3.5" />
        )}
        Вернуть звук и микрофон
      </button>
    </div>
  );
}
