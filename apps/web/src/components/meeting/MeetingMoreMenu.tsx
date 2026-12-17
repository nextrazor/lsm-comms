import {
  Bot,
  Check,
  Hand,
  Layers,
  LayoutGrid,
  Link2,
  PenTool,
  SmilePlus,
  Sparkles,
  User,
  UserPlus,
  VolumeX,
} from "lucide-react";
import { useMeetingCtx } from "./MeetingContext";

const LAYOUT_MODES = [
  ["grid", "Сетка", LayoutGrid],
  ["speaker", "Докладчик", User],
] as const;

export function MeetingMoreMenu({ connected }: { connected: boolean }) {
  const c = useMeetingCtx();
  return (
    <div
      data-testid="more-menu-popover"
      className="animate-lsm-popover absolute bottom-full right-0 z-50 mb-3 w-64 overflow-hidden rounded-2xl border border-white/15 bg-surface-elevated p-1.5 text-zinc-100 shadow-2xl shadow-black/80"
    >
      <div className="sm:hidden">
        <button
          type="button"
          onClick={() => {
            c.setOpenPopover(null);
            c.toggleRaiseHand();
          }}
          disabled={!connected}
          className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/[0.08] disabled:opacity-40 transition cursor-pointer"
        >
          <span className="inline-flex items-center gap-2.5">
            <Hand className={`h-4 w-4 ${c.handRaised ? "text-amber-400" : "text-zinc-300"}`} />
            <span>{c.handRaised ? "Опустить руку" : "Поднять руку"}</span>
          </span>
          {c.handRaised && (
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
              Поднята
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => c.setOpenPopover("reactions")}
          disabled={!connected}
          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/[0.08] disabled:opacity-40 transition cursor-pointer"
        >
          <SmilePlus className="h-4 w-4 text-zinc-300" />
          <span>Отправить реакцию</span>
        </button>
        {c.isEmployee && c.userToken && (
          <button
            type="button"
            onClick={() => {
              c.setOpenPopover(null);
              c.setInviteModalOpen(true);
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/[0.08] transition cursor-pointer"
          >
            <UserPlus className="h-4 w-4 text-sky-400" />
            <span>Пригласить коллегу</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            c.setOpenPopover(null);
            c.onCopyInviteLink();
          }}
          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/[0.08] transition cursor-pointer"
        >
          <Link2 className="h-4 w-4 text-zinc-300" />
          <span>{c.copied ? "Ссылка скопирована" : "Скопировать ссылку"}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            c.setOpenPopover(null);
            c.setRightPanel((p) => (p === "plushkin" ? null : "plushkin"));
          }}
          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/[0.08] transition cursor-pointer"
        >
          <Bot className="h-4 w-4 text-zinc-300" />
          <span>Ассистент Плюшкин</span>
        </button>
        <div className="my-1 h-px bg-white/[0.08]" />
        <div className="px-3 py-1 text-[10px] font-medium uppercase tracking-wider text-zinc-400">
          Раскладка
        </div>
        {LAYOUT_MODES.map(([mode, label, Icon]) => (
          <button
            key={mode}
            type="button"
            onClick={() => {
              c.setViewMode(mode);
              c.setOpenPopover(null);
            }}
            className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition cursor-pointer ${c.viewMode === mode ? "bg-white/12 font-medium text-white" : "text-zinc-200 hover:bg-white/[0.08]"}`}
          >
            <span className="inline-flex items-center gap-2.5">
              <Icon className="h-4 w-4 text-zinc-300" />
              <span>{label}</span>
            </span>
            {c.viewMode === mode && <Check className="h-3.5 w-3.5 text-emerald-400" />}
          </button>
        ))}
        <div className="my-1 h-px bg-white/[0.08]" />
      </div>
      <button
        type="button"
        onClick={() => {
          c.setOpenPopover(null);
          c.setMediaModalOpen(true);
        }}
        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/[0.08] transition cursor-pointer"
      >
        <Sparkles className="h-4 w-4 text-sky-400" />
        <span>Фон, размытие и устройства</span>
      </button>
      {(c.canModerateMeeting || c.canManageAgent) && <div className="my-1 h-px bg-white/[0.08]" />}
      <button
        type="button"
        data-testid="more-menu-whiteboard-btn"
        onClick={() => {
          c.setOpenPopover(null);
          c.whiteboard.toggleWhiteboardStage();
        }}
        className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/[0.08] transition cursor-pointer"
      >
        <span className="inline-flex items-center gap-2.5">
          <PenTool className="h-4 w-4 text-emerald-400" />
          <span>{c.whiteboard.stageOpen ? "Скрыть доску" : "Совместная доска"}</span>
        </span>
        {c.whiteboard.boards.length > 0 && (
          <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
            {c.whiteboard.boards.length}
          </span>
        )}
      </button>
      {c.canModerateMeeting && (
        <button
          type="button"
          data-testid="more-menu-breakouts-btn"
          onClick={() => {
            c.setOpenPopover(null);
            c.setRightPanel("breakouts");
          }}
          className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/[0.08] transition cursor-pointer"
        >
          <span className="inline-flex items-center gap-2.5">
            <Layers className="h-4 w-4 text-sky-400" />
            <span>Сессионные залы</span>
          </span>
          {c.breakout.breakoutRoomsEnabled && (
            <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
              Вкл
            </span>
          )}
        </button>
      )}
      {c.canManageAgent && (
        <button
          type="button"
          onClick={() => {
            c.setOpenPopover(null);
            void c.plushkin.toggleAiAgent();
          }}
          disabled={c.plushkin.agentBusy}
          className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/[0.08] disabled:opacity-40 transition cursor-pointer"
        >
          <span className="inline-flex items-center gap-2.5">
            <Bot className="h-4 w-4 text-zinc-300" />
            <span>{c.aiActive ? "Отключить ассистента" : "Пригласить ассистента"}</span>
          </span>
          {c.aiActive && (
            <span className="rounded bg-white/12 px-1.5 py-0.5 text-[10px] text-zinc-200">Вкл</span>
          )}
        </button>
      )}
      {c.canModerateMeeting && c.userToken && (
        <button
          type="button"
          data-testid="mute-all-btn"
          onClick={() => {
            c.setOpenPopover(null);
            c.handleMuteAll();
          }}
          disabled={c.muteAllBusy || !connected}
          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/[0.08] disabled:opacity-40 transition cursor-pointer"
        >
          <VolumeX className="h-4 w-4 text-zinc-300" />
          <span>Выключить звук всем</span>
        </button>
      )}
    </div>
  );
}
