import type { WhiteboardFolderColor } from "@lsm/shared/client";

export const WHITEBOARD_FOLDER_COLOR_META: Record<
  WhiteboardFolderColor,
  { label: string; dot: string; badge: string; ring: string }
> = {
  sky: {
    label: "Голубой",
    dot: "bg-sky-400",
    badge: "bg-sky-500/15 text-sky-300 border-sky-500/30",
    ring: "ring-sky-400",
  },
  emerald: {
    label: "Зелёный",
    dot: "bg-emerald-400",
    badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    ring: "ring-emerald-400",
  },
  amber: {
    label: "Янтарный",
    dot: "bg-amber-400",
    badge: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    ring: "ring-amber-400",
  },
  violet: {
    label: "Фиолетовый",
    dot: "bg-violet-400",
    badge: "bg-violet-500/15 text-violet-300 border-violet-500/30",
    ring: "ring-violet-400",
  },
  rose: {
    label: "Розовый",
    dot: "bg-rose-400",
    badge: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    ring: "ring-rose-400",
  },
  slate: {
    label: "Серый",
    dot: "bg-slate-400",
    badge: "bg-slate-500/15 text-slate-300 border-slate-500/30",
    ring: "ring-slate-400",
  },
};
