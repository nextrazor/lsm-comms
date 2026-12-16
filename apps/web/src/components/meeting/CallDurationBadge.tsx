import { Timer } from "lucide-react";
import { memo, useEffect, useState } from "react";
import { formatCallDuration } from "../../lib/dateTime";

export const CallDurationBadge = memo(function CallDurationBadge({
  startedAt,
}: {
  startedAt: number;
}) {
  const [elapsedSec, setElapsedSec] = useState(() =>
    Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
  );
  useEffect(() => {
    const sync = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    let id: number | null = null;
    const syncTimer = () => {
      if (document.hidden) {
        if (id !== null) {
          window.clearInterval(id);
          id = null;
        }
      } else {
        sync();
        if (id === null) id = window.setInterval(sync, 1000);
      }
    };
    syncTimer();
    document.addEventListener("visibilitychange", syncTimer);
    return () => {
      document.removeEventListener("visibilitychange", syncTimer);
      if (id !== null) window.clearInterval(id);
    };
  }, [startedAt]);
  const hrs = Math.floor(elapsedSec / 3600);
  const mins = Math.floor((elapsedSec % 3600) / 60);
  const secs = elapsedSec % 60;
  const formatted =
    hrs > 0
      ? `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
      : `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return (
    <div
      className="inline-flex items-center gap-1 sm:gap-1.5 px-1 sm:px-2 text-[11px] sm:text-[13px] font-medium tabular-nums text-zinc-300 sm:text-zinc-200 shrink-0"
      title={`Длительность звонка: ${formatCallDuration(elapsedSec)}`}
    >
      <Timer className="hidden sm:block h-3.5 w-3.5 text-zinc-400" />
      <span>{formatted}</span>
    </div>
  );
});
