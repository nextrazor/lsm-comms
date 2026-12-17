import type { TrackReferenceOrPlaceholder } from "@livekit/components-react";
import { ChevronLeft, PanelRightClose, Users } from "lucide-react";
import type { ReactNode } from "react";

export function ParticipantSideStrip({
  tracks,
  hidden,
  narrow = false,
  onToggleHidden,
  renderTile,
}: {
  tracks: TrackReferenceOrPlaceholder[];
  hidden: boolean;
  narrow?: boolean;
  onToggleHidden: () => void;
  renderTile: (tr: TrackReferenceOrPlaceholder) => ReactNode;
}) {
  if (hidden || tracks.length === 0) return null;

  return (
    <section
      data-testid="participants-side-strip"
      aria-label="Список участников в кадре"
      className={`flex min-h-0 shrink-0 flex-col rounded-2xl border border-white/[0.08] bg-surface-subtle/80 p-2 ${narrow ? "w-[92px] sm:w-44 xl:w-52" : "w-[100px] sm:w-48 lg:w-56"}`}
    >
      <div className="flex shrink-0 items-center justify-between gap-1 px-1 pb-2">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-zinc-200">
          <Users className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          <span className="hidden sm:inline truncate">Участники</span>
          <span className="tabular-nums text-zinc-400">{tracks.length}</span>
        </span>
        <button
          type="button"
          data-testid="toggle-participants-strip-btn"
          data-strip-hidden="false"
          onClick={onToggleHidden}
          title="Скрыть список участников"
          aria-label="Скрыть список участников"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-zinc-300 transition hover:bg-white/10 hover:text-white cursor-pointer"
        >
          <PanelRightClose className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="lsm-scroll flex flex-1 min-h-0 flex-col gap-2 overflow-y-auto pr-0.5">
        {tracks.map(renderTile)}
      </div>
    </section>
  );
}

export function ParticipantStripExpandTab({
  count,
  onShow,
}: {
  count: number;
  onShow: () => void;
}) {
  return (
    <button
      type="button"
      data-testid="toggle-participants-strip-btn"
      data-strip-hidden="true"
      onClick={onShow}
      title="Показать список участников"
      aria-label="Показать список участников"
      className="absolute right-2 top-1/2 z-30 -translate-y-1/2 inline-flex items-center gap-1 rounded-xl border border-white/15 bg-surface/85 px-2 py-2 text-xs font-medium text-zinc-100 shadow-lg backdrop-blur-md transition hover:bg-surface-elevated cursor-pointer"
    >
      <ChevronLeft className="h-3.5 w-3.5 text-zinc-300" />
      <Users className="h-3.5 w-3.5 text-sky-300" />
      <span className="tabular-nums">{count}</span>
    </button>
  );
}
