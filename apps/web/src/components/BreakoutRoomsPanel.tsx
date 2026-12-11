import { useEffect, useMemo, useState, type FormEvent } from "react";
import type {
  BreakoutAssignmentMode,
  BreakoutParticipantDTO,
  BreakoutRoomDTO,
  BreakoutSessionPublicDTO,
  CreateBreakoutSessionInput,
  UpdateBreakoutOptionsInput,
} from "@lsm/shared";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  Clock,
  DoorOpen,
  HandHelping,
  Layers,
  Loader2,
  Megaphone,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Shield,
  Shuffle,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { computeEstimatedPerRoom, formatBreakoutCountdown } from "../lib/breakoutRooms";

export interface BreakoutRoomChatMessage {
  id: string;
  senderIdentity: string;
  senderName: string;
  text: string;
  sentAt: string;
}

export interface BreakoutRoomsPanelProps {
  session: BreakoutSessionPublicDTO | null;
  breakoutRoomsEnabled: boolean;
  canManage: boolean;
  myIdentity: string;
  myAssignedRoomId: string | null;
  activeBreakoutRoomId: string | null;
  switchingRoom: boolean;
  busyAction: string | null;
  recordingActive: boolean;
  agentActive: boolean;
  mainParticipantCount?: number;
  onClose: () => void;
  onCreateSession: (input: CreateBreakoutSessionInput) => Promise<void>;
  onUpdateOptions: (input: UpdateBreakoutOptionsInput) => Promise<void>;
  onAddRoom: (name?: string) => Promise<void>;
  onRenameRoom: (roomId: string, name: string) => Promise<void>;
  onDeleteRoom: (roomId: string) => Promise<void>;
  onAssignParticipant: (identity: string, roomId: string | null) => Promise<void>;
  onAutoAssign: (onlyUnassigned?: boolean, includeManagers?: boolean) => Promise<void>;
  onOpenAllRooms: () => Promise<void>;
  onCloseAllRooms: (immediate?: boolean) => Promise<void>;
  onJoinRoom: (roomId: string | null) => Promise<void>;
  onBroadcast: (message: string) => Promise<void>;
  onRequestHelp: () => Promise<void>;
  onResolveHelp: (requestId: string) => Promise<void>;
  onDisableBreakouts?: () => Promise<void>;
}

const COUNTDOWN_OPTIONS = [0, 10, 15, 30, 60, 120] as const;

const ASSIGNMENT_MODES: Array<{
  value: BreakoutAssignmentMode;
  title: string;
  hint: string;
}> = [
  {
    value: "automatic",
    title: "Автоматически",
    hint: "Распределить участников поровну по залам",
  },
  {
    value: "manual",
    title: "Вручную",
    hint: "Вы сами назначите участников в нужные залы",
  },
  {
    value: "self_select",
    title: "Участники выбирают зал",
    hint: "Каждый сможет свободно выбрать и сменить зал",
  },
];

function useNowTick(enabled: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [enabled]);
  return nowMs;
}

function ParticipantBadges({ participant }: { participant: BreakoutParticipantDTO }) {
  return (
    <>
      {participant.isManager && (
        <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-violet-500/20 px-1.5 py-0 text-[10px] font-medium text-violet-200">
          <Shield className="h-2.5 w-2.5" />
          Мод.
        </span>
      )}
      {participant.isExternal && (
        <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0 text-[10px] font-medium text-amber-200">
          Гость
        </span>
      )}
    </>
  );
}

interface BreakoutOptionsAccordionProps {
  expanded: boolean;
  onToggle: () => void;
  disabled: boolean;
  allowSelfSelect: boolean;
  allowReturnToMain: boolean;
  autoMoveParticipants: boolean;
  durationMinutes: number | null;
  countdownSeconds: number;
  showIncludeManagers?: boolean;
  includeManagers?: boolean;
  onChangeAllowSelfSelect: (next: boolean) => void;
  onChangeAllowReturnToMain: (next: boolean) => void;
  onChangeAutoMove: (next: boolean) => void;
  onChangeDurationMinutes: (next: number | null) => void;
  onChangeCountdownSeconds: (next: number) => void;
  onChangeIncludeManagers?: (next: boolean) => void;
}

function BreakoutOptionsAccordion({
  expanded,
  onToggle,
  disabled,
  allowSelfSelect,
  allowReturnToMain,
  autoMoveParticipants,
  durationMinutes,
  countdownSeconds,
  showIncludeManagers = false,
  includeManagers = false,
  onChangeAllowSelfSelect,
  onChangeAllowReturnToMain,
  onChangeAutoMove,
  onChangeDurationMinutes,
  onChangeCountdownSeconds,
  onChangeIncludeManagers,
}: BreakoutOptionsAccordionProps) {
  const [durationDraft, setDurationDraft] = useState(() =>
    String(durationMinutes ?? 15),
  );

  useEffect(() => {
    if (durationMinutes !== null) {
      setDurationDraft(String(durationMinutes));
    }
  }, [durationMinutes]);

  const commitDurationDraft = () => {
    if (durationMinutes === null) return;
    const parsed = Math.round(Number(durationDraft));
    const clamped = Number.isFinite(parsed) ? Math.max(1, Math.min(240, parsed)) : 15;
    setDurationDraft(String(clamped));
    if (clamped !== durationMinutes) {
      onChangeDurationMinutes(clamped);
    }
  };

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#18191B] overflow-hidden">
      <button
        type="button"
        data-testid="breakout-options-toggle"
        aria-expanded={expanded}
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-medium text-zinc-200 hover:bg-white/[0.04] transition cursor-pointer"
      >
        <span>Параметры залов</span>
        <ChevronDown
          className={`h-4 w-4 text-zinc-400 transition-transform ${
            expanded ? "rotate-180" : ""
          }`}
        />
      </button>

      {expanded && (
        <div className="space-y-2.5 border-t border-white/[0.07] px-3 py-3 text-xs">
          <label className="flex items-start justify-between gap-2 cursor-pointer">
            <span className="text-zinc-300 leading-snug">
              Разрешить участникам самостоятельно выбирать зал
            </span>
            <input
              type="checkbox"
              data-testid="breakout-opt-self-select"
              disabled={disabled}
              checked={allowSelfSelect}
              onChange={(e) => onChangeAllowSelfSelect(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/20 bg-[#222630] text-sky-500"
            />
          </label>

          <label className="flex items-start justify-between gap-2 cursor-pointer">
            <span className="text-zinc-300 leading-snug">
              Разрешить участникам возвращаться в общий зал
            </span>
            <input
              type="checkbox"
              data-testid="breakout-opt-return-main"
              disabled={disabled}
              checked={allowReturnToMain}
              onChange={(e) => onChangeAllowReturnToMain(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/20 bg-[#222630] text-sky-500"
            />
          </label>

          <label className="flex items-start justify-between gap-2 cursor-pointer">
            <span className="text-zinc-300 leading-snug">
              Автоматически перемещать назначенных участников в залы
            </span>
            <input
              type="checkbox"
              data-testid="breakout-opt-auto-move"
              disabled={disabled}
              checked={autoMoveParticipants}
              onChange={(e) => onChangeAutoMove(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/20 bg-[#222630] text-sky-500"
            />
          </label>

          {showIncludeManagers && onChangeIncludeManagers && (
            <label className="flex items-start justify-between gap-2 cursor-pointer">
              <span className="text-zinc-300 leading-snug">
                Включать модераторов в автораспределение
              </span>
              <input
                type="checkbox"
                data-testid="breakout-opt-include-managers"
                disabled={disabled}
                checked={includeManagers}
                onChange={(e) => onChangeIncludeManagers(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/20 bg-[#222630] text-sky-500"
              />
            </label>
          )}

          <div className="space-y-1.5 pt-1 border-t border-white/[0.06]">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-zinc-300">Закрыть залы автоматически</span>
              <input
                type="checkbox"
                data-testid="breakout-opt-duration-enabled"
                disabled={disabled}
                checked={durationMinutes !== null}
                onChange={(e) => onChangeDurationMinutes(e.target.checked ? 15 : null)}
                className="h-4 w-4 shrink-0 rounded border-white/20 bg-[#222630] text-sky-500"
              />
            </label>
            {durationMinutes !== null && (
              <div className="flex items-center gap-2 pl-0.5">
                <input
                  type="number"
                  min={1}
                  max={240}
                  data-testid="breakout-opt-duration-minutes"
                  disabled={disabled}
                  value={durationDraft}
                  onChange={(e) => setDurationDraft(e.target.value)}
                  onBlur={commitDurationDraft}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitDurationDraft();
                    }
                  }}
                  className="w-20 rounded-lg border border-white/12 bg-[#222630] px-2.5 py-1 text-center text-xs text-white focus:border-sky-500/60 focus:outline-none"
                />
                <span className="text-zinc-400">минут (1–240)</span>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
            <span className="text-zinc-300">Отсчёт при закрытии</span>
            <select
              data-testid="breakout-opt-countdown"
              disabled={disabled}
              value={String(countdownSeconds)}
              onChange={(e) => onChangeCountdownSeconds(Number(e.target.value))}
              className="rounded-lg border border-white/12 bg-[#222630] px-2 py-1 text-xs text-zinc-100 focus:border-sky-500/60 focus:outline-none"
            >
              {COUNTDOWN_OPTIONS.map((sec) => (
                <option key={sec} value={String(sec)}>
                  {sec === 0 ? "Мгновенно (0 сек)" : `${sec} сек`}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Right sidebar panel for setting up, managing, and joining Breakout Rooms.
 */
export function BreakoutRoomsPanel({
  session,
  breakoutRoomsEnabled,
  canManage,
  myIdentity,
  myAssignedRoomId,
  activeBreakoutRoomId,
  switchingRoom,
  busyAction,
  recordingActive,
  agentActive,
  mainParticipantCount,
  onClose,
  onCreateSession,
  onUpdateOptions,
  onAddRoom,
  onRenameRoom,
  onDeleteRoom,
  onAssignParticipant,
  onAutoAssign,
  onOpenAllRooms,
  onCloseAllRooms,
  onJoinRoom,
  onBroadcast,
  onRequestHelp,
  onResolveHelp,
  onDisableBreakouts,
}: BreakoutRoomsPanelProps) {
  const [recreating, setRecreating] = useState(false);
  const [setupRoomCount, setSetupRoomCount] = useState(2);
  const [setupMode, setSetupMode] = useState<BreakoutAssignmentMode>("automatic");
  const [setupAllowSelfSelect, setSetupAllowSelfSelect] = useState(false);
  const [setupAllowReturnToMain, setSetupAllowReturnToMain] = useState(true);
  const [setupAutoMove, setSetupAutoMove] = useState(true);
  const [setupDurationMinutes, setSetupDurationMinutes] = useState<number | null>(null);
  const [setupCountdownSeconds, setSetupCountdownSeconds] = useState(30);
  const [setupIncludeManagers, setSetupIncludeManagers] = useState(false);
  const [optionsExpanded, setOptionsExpanded] = useState(false);

  const [editingRoomId, setEditingRoomId] = useState<string | null>(null);
  const [editingRoomName, setEditingRoomName] = useState("");
  const [broadcastDraft, setBroadcastDraft] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [localBusy, setLocalBusy] = useState<string | null>(null);

  const effectiveBusy = busyAction ?? localBusy;
  const isBusy = effectiveBusy !== null || switchingRoom;

  const isRunning = session?.status === "open" || session?.status === "closing";
  const nowMs = useNowTick(Boolean(isRunning && (session?.closingEndsAt || session?.autoCloseAt)));

  useEffect(() => {
    if (session?.status === "open" || session?.status === "closing") {
      setRecreating(false);
    }
  }, [session?.status]);

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setLocalError(null);
    setLocalBusy(key);
    try {
      await fn();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Не удалось выполнить операцию");
    } finally {
      setLocalBusy(null);
    }
  };

  const roomsById = useMemo(
    () => new Map((session?.rooms ?? []).map((room) => [room.id, room])),
    [session?.rooms],
  );

  const openHelpRequests = useMemo(
    () => (session?.helpRequests ?? []).filter((req) => req.status === "open"),
    [session?.helpRequests],
  );

  const estimatedParticipants = useMemo(() => {
    if (session?.participants && session.participants.length > 0) {
      return session.participants.filter((p) => setupIncludeManagers || !p.isManager).length;
    }
    if (typeof mainParticipantCount === "number") {
      return setupIncludeManagers ? mainParticipantCount : Math.max(0, mainParticipantCount - 1);
    }
    return 0;
  }, [session?.participants, mainParticipantCount, setupIncludeManagers]);

  const activeCountdown = session
    ? session.status === "closing"
      ? formatBreakoutCountdown(session.closingEndsAt, nowMs)
      : formatBreakoutCountdown(session.autoCloseAt, nowMs)
    : null;

  const startRenameRoom = (room: BreakoutRoomDTO) => {
    setEditingRoomId(room.id);
    setEditingRoomName(room.name);
  };

  const submitRenameRoom = async (roomId: string) => {
    const trimmed = editingRoomName.trim();
    const current = roomsById.get(roomId);
    setEditingRoomId(null);
    if (!trimmed || (current && current.name === trimmed)) {
      return;
    }
    await runAction(`rename-${roomId}`, () => onRenameRoom(roomId, trimmed));
  };

  const handleCreate = async (openImmediately: boolean) => {
    const payload: CreateBreakoutSessionInput = {
      roomCount: setupRoomCount,
      assignmentMode: setupMode,
      allowSelfSelect: setupAllowSelfSelect,
      allowReturnToMain: setupAllowReturnToMain,
      autoMoveParticipants: setupAutoMove,
      durationMinutes: setupDurationMinutes,
      countdownSeconds: setupCountdownSeconds,
      includeManagersInAutoAssign: setupIncludeManagers,
      openImmediately,
    };
    await runAction(openImmediately ? "create-open" : "create", async () => {
      await onCreateSession(payload);
      setRecreating(false);
    });
  };

  const handleSelectSetupMode = (mode: BreakoutAssignmentMode) => {
    setSetupMode(mode);
    setSetupAllowSelfSelect(mode === "self_select");
  };

  const handleBroadcastSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = broadcastDraft.trim();
    if (!trimmed) return;
    await runAction("broadcast", async () => {
      await onBroadcast(trimmed);
      setBroadcastDraft("");
    });
  };

  const showSetupView =
    canManage && (!session || session.status === "closed" || (session.status === "draft" && recreating));
  const showDraftView = canManage && session?.status === "draft" && !recreating;
  const showOpenView = canManage && isRunning && session !== null;

  const statusBadgeText =
    session?.status === "draft"
      ? "Черновик"
      : session?.status === "open"
        ? "Открыты"
        : session?.status === "closing"
          ? "Закрытие"
          : null;

  const renderRoomHeader = (
    room: BreakoutRoomDTO,
    index: number,
    rightBadge: React.ReactNode,
  ) => {
    const isEditing = editingRoomId === room.id;
    const canDelete = (session?.rooms.length ?? 0) > 1;

    return (
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-3 py-2">
        {isEditing ? (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <input
              type="text"
              autoFocus
              maxLength={60}
              data-testid={`breakout-room-rename-input-${index}`}
              value={editingRoomName}
              onChange={(e) => setEditingRoomName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void submitRenameRoom(room.id);
                } else if (e.key === "Escape") {
                  setEditingRoomId(null);
                }
              }}
              className="min-w-0 flex-1 rounded-lg border border-sky-500/60 bg-[#222630] px-2 py-1 text-xs text-white focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void submitRenameRoom(room.id)}
              aria-label="Сохранить название зала"
              className="rounded-md bg-sky-600 p-1 text-white hover:bg-sky-500 cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setEditingRoomId(null)}
              aria-label="Отменить переименование"
              className="rounded-md bg-white/10 p-1 text-zinc-300 hover:bg-white/20 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-1.5">
            <DoorOpen className="h-3.5 w-3.5 shrink-0 text-sky-400" />
            <span className="truncate text-xs font-semibold text-white">{room.name}</span>
            <button
              type="button"
              data-testid={`breakout-room-rename-btn-${index}`}
              disabled={isBusy}
              onClick={() => startRenameRoom(room)}
              title="Переименовать зал"
              aria-label={`Переименовать ${room.name}`}
              className="rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100 disabled:opacity-40 cursor-pointer"
            >
              <Pencil className="h-3 w-3" />
            </button>
          </div>
        )}

        {!isEditing && (
          <div className="flex shrink-0 items-center gap-1.5">
            {rightBadge}
            {canDelete && (
              <button
                type="button"
                data-testid={`breakout-room-delete-btn-${index}`}
                disabled={isBusy}
                onClick={() => void runAction(`delete-${room.id}`, () => onDeleteRoom(room.id))}
                title="Удалить зал"
                aria-label={`Удалить ${room.name}`}
                className="rounded-md p-1 text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300 disabled:opacity-40 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      data-testid="breakout-rooms-panel"
      className="lsm-cinema-dark fixed inset-0 z-40 pt-safe pb-safe sm:pt-0 sm:pb-0 sm:static sm:z-auto sm:w-96 sm:max-w-md animate-lsm-slide-in-right flex w-full shrink-0 flex-col border-l border-white/[0.08] bg-[#12151C] text-zinc-100"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3 shrink-0">
        <div className="flex min-w-0 items-center gap-2">
          <Layers className="h-4 w-4 shrink-0 text-sky-400" />
          <span className="truncate text-sm font-semibold text-white">Сессионные залы</span>
          {statusBadgeText && (
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                session?.status === "closing"
                  ? "bg-amber-500/20 text-amber-200 border border-amber-500/35"
                  : session?.status === "open"
                    ? "bg-emerald-500/20 text-emerald-200 border border-emerald-500/35"
                    : "bg-zinc-700/60 text-zinc-200 border border-white/10"
              }`}
            >
              {statusBadgeText}
            </span>
          )}
          {activeCountdown && (
            <span
              data-testid="breakout-panel-timer"
              className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-[#222630] px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-zinc-200"
            >
              <Clock className="h-2.5 w-2.5" />
              {activeCountdown}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {canManage &&
            onDisableBreakouts &&
            breakoutRoomsEnabled &&
            (!session || session.status === "closed" || session.status === "draft") && (
              <button
                type="button"
                data-testid="breakout-disable-btn"
                disabled={isBusy}
                onClick={() => void runAction("disable", onDisableBreakouts)}
                title="Отключить сессионные залы для этой встречи"
                className="rounded-lg border border-white/10 bg-[#222630] px-2 py-1 text-[11px] font-medium text-zinc-300 hover:bg-rose-500/20 hover:text-rose-200 disabled:opacity-50 transition cursor-pointer"
              >
                Отключить
              </button>
            )}
          <button
            type="button"
            data-testid="breakout-panel-close-btn"
            onClick={onClose}
            aria-label="Закрыть панель сессионных залов"
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white transition cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {localError && (
        <div
          data-testid="breakout-panel-error"
          className="mx-3 mt-3 flex items-start justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-950/75 px-3 py-2 text-xs text-rose-100"
        >
          <span>{localError}</span>
          <button
            type="button"
            onClick={() => setLocalError(null)}
            className="shrink-0 rounded p-0.5 text-rose-200 hover:bg-white/10 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* SETUP VIEW (Manager) */}
      {showSetupView && (
        <>
          <div className="lsm-scroll flex-1 overflow-y-auto p-3.5 space-y-4">
            <div className="rounded-xl border border-white/[0.08] bg-[#18191B] p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-200">Количество залов</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="breakout-room-count-dec"
                    disabled={isBusy || setupRoomCount <= 1}
                    onClick={() => setSetupRoomCount((c) => Math.max(1, c - 1))}
                    aria-label="Уменьшить число залов"
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/12 bg-[#222630] text-zinc-200 hover:bg-[#2C313E] disabled:opacity-40 cursor-pointer"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <span
                    data-testid="breakout-room-count-value"
                    className="min-w-[2rem] text-center text-sm font-semibold tabular-nums text-white"
                  >
                    {setupRoomCount}
                  </span>
                  <button
                    type="button"
                    data-testid="breakout-room-count-inc"
                    disabled={isBusy || setupRoomCount >= 20}
                    onClick={() => setSetupRoomCount((c) => Math.min(20, c + 1))}
                    aria-label="Увеличить число залов"
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/12 bg-[#222630] text-zinc-200 hover:bg-[#2C313E] disabled:opacity-40 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                <span>Участников для распределения: {estimatedParticipants}</span>
                <span className="font-medium text-sky-300">
                  {computeEstimatedPerRoom(estimatedParticipants, setupRoomCount)}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Способ распределения
              </div>
              <div className="space-y-1.5">
                {ASSIGNMENT_MODES.map((mode) => {
                  const active = setupMode === mode.value;
                  return (
                    <button
                      key={mode.value}
                      type="button"
                      data-testid={`breakout-mode-${mode.value}`}
                      onClick={() => handleSelectSetupMode(mode.value)}
                      className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${
                        active
                          ? "border-sky-500/60 bg-sky-500/15 text-white"
                          : "border-white/[0.07] bg-[#18191B] text-zinc-300 hover:bg-[#222630]"
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                          active ? "border-sky-400 bg-sky-500" : "border-white/25"
                        }`}
                      >
                        {active && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-medium">{mode.title}</div>
                        <div className="mt-0.5 text-[11px] text-zinc-400">{mode.hint}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <BreakoutOptionsAccordion
              expanded={optionsExpanded}
              onToggle={() => setOptionsExpanded((prev) => !prev)}
              disabled={isBusy}
              allowSelfSelect={setupAllowSelfSelect}
              allowReturnToMain={setupAllowReturnToMain}
              autoMoveParticipants={setupAutoMove}
              durationMinutes={setupDurationMinutes}
              countdownSeconds={setupCountdownSeconds}
              showIncludeManagers={true}
              includeManagers={setupIncludeManagers}
              onChangeAllowSelfSelect={setSetupAllowSelfSelect}
              onChangeAllowReturnToMain={setSetupAllowReturnToMain}
              onChangeAutoMove={setSetupAutoMove}
              onChangeDurationMinutes={setSetupDurationMinutes}
              onChangeCountdownSeconds={setSetupCountdownSeconds}
              onChangeIncludeManagers={setSetupIncludeManagers}
            />
          </div>

          <div className="border-t border-white/[0.08] bg-[#12151C] p-3 space-y-2 shrink-0">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="breakout-create-btn"
                disabled={isBusy}
                onClick={() => void handleCreate(false)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#222630] px-3 py-2 text-xs font-medium text-zinc-100 hover:bg-[#2C313E] disabled:opacity-50 transition cursor-pointer"
              >
                {effectiveBusy === "create" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Создать залы
              </button>
              <button
                type="button"
                data-testid="breakout-create-open-btn"
                disabled={isBusy}
                onClick={() => void handleCreate(true)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 transition cursor-pointer"
              >
                {effectiveBusy === "create-open" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Создать и открыть
              </button>
            </div>
            {recreating && session?.status === "draft" && (
              <button
                type="button"
                onClick={() => setRecreating(false)}
                className="w-full rounded-lg py-1 text-center text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                Назад к текущему черновику
              </button>
            )}
          </div>
        </>
      )}

      {/* DRAFT VIEW (Manager) */}
      {showDraftView && session && (
        <>
          <div className="lsm-scroll flex-1 overflow-y-auto p-3 space-y-3">
            <BreakoutOptionsAccordion
              expanded={optionsExpanded}
              onToggle={() => setOptionsExpanded((prev) => !prev)}
              disabled={isBusy}
              allowSelfSelect={session.allowSelfSelect}
              allowReturnToMain={session.allowReturnToMain}
              autoMoveParticipants={session.autoMoveParticipants}
              durationMinutes={session.durationMinutes}
              countdownSeconds={session.countdownSeconds}
              onChangeAllowSelfSelect={(val) =>
                void runAction("options", () => onUpdateOptions({ allowSelfSelect: val }))
              }
              onChangeAllowReturnToMain={(val) =>
                void runAction("options", () => onUpdateOptions({ allowReturnToMain: val }))
              }
              onChangeAutoMove={(val) =>
                void runAction("options", () => onUpdateOptions({ autoMoveParticipants: val }))
              }
              onChangeDurationMinutes={(val) =>
                void runAction("options", () => onUpdateOptions({ durationMinutes: val }))
              }
              onChangeCountdownSeconds={(val) =>
                void runAction("options", () => onUpdateOptions({ countdownSeconds: val }))
              }
            />

            {(() => {
              const unassigned = session.participants.filter((p) => !p.assignedRoomId);
              const hasAssigned = session.participants.some((p) => Boolean(p.assignedRoomId));
              return (
                <div className="rounded-xl border border-white/[0.08] bg-[#18191B] overflow-hidden">
                  <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-3 py-2">
                    <span className="text-xs font-semibold text-zinc-200">
                      Не распределены ({unassigned.length})
                    </span>
                    <button
                      type="button"
                      data-testid="breakout-auto-assign-btn"
                      disabled={isBusy || session.rooms.length === 0}
                      onClick={() =>
                        void runAction("auto-assign", () => onAutoAssign(hasAssigned && unassigned.length > 0, false))
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/15 px-2 py-1 text-[11px] font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-40 transition cursor-pointer"
                    >
                      <Shuffle className="h-3 w-3" />
                      Распределить автоматически
                    </button>
                  </div>
                  {unassigned.length === 0 ? (
                    <div className="px-3 py-2.5 text-[11px] text-zinc-400">
                      Все участники распределены по залам
                    </div>
                  ) : (
                    <div className="divide-y divide-white/[0.05]">
                      {unassigned.map((p) => (
                        <div
                          key={p.identity}
                          className="flex items-center justify-between gap-2 px-3 py-2"
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                p.isConnected ? "bg-emerald-400" : "bg-zinc-500"
                              }`}
                            />
                            <span className="truncate text-xs text-zinc-100">{p.displayName}</span>
                            <ParticipantBadges participant={p} />
                          </div>
                          <select
                            data-testid={`breakout-assign-select-${p.identity}`}
                            disabled={isBusy}
                            value=""
                            onChange={(e) => {
                              const target = e.target.value || null;
                              void runAction(`assign-${p.identity}`, () =>
                                onAssignParticipant(p.identity, target),
                              );
                            }}
                            className="max-w-[130px] shrink-0 rounded-lg border border-white/12 bg-[#222630] px-2 py-1 text-[11px] text-zinc-100 focus:border-sky-500/60 focus:outline-none"
                          >
                            <option value="">Общий зал</option>
                            {session.rooms.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="space-y-2.5">
              {session.rooms.map((room, index) => {
                const assigned = session.participants.filter((p) => p.assignedRoomId === room.id);
                return (
                  <div
                    key={room.id}
                    data-testid={`breakout-room-card-${index}`}
                    className="rounded-xl border border-white/[0.08] bg-[#18191B] overflow-hidden"
                  >
                    {renderRoomHeader(
                      room,
                      index,
                      <span className="rounded-full bg-[#222630] px-2 py-0.5 text-[10px] font-semibold tabular-nums text-zinc-300">
                        {assigned.length}
                      </span>,
                    )}

                    {assigned.length === 0 ? (
                      <div className="px-3 py-2.5 text-[11px] text-zinc-500">
                        Пока никого не назначено
                      </div>
                    ) : (
                      <div className="divide-y divide-white/[0.05]">
                        {assigned.map((p) => (
                          <div
                            key={p.identity}
                            className="flex items-center justify-between gap-2 px-3 py-2"
                          >
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span
                                className={`h-2 w-2 shrink-0 rounded-full ${
                                  p.isConnected ? "bg-emerald-400" : "bg-zinc-500"
                                }`}
                              />
                              <span className="truncate text-xs text-zinc-100">{p.displayName}</span>
                              <ParticipantBadges participant={p} />
                            </div>
                            <select
                              data-testid={`breakout-assign-select-${p.identity}`}
                              disabled={isBusy}
                              value={room.id}
                              onChange={(e) => {
                                const target = e.target.value || null;
                                void runAction(`assign-${p.identity}`, () =>
                                  onAssignParticipant(p.identity, target),
                                );
                              }}
                              className="max-w-[130px] shrink-0 rounded-lg border border-white/12 bg-[#222630] px-2 py-1 text-[11px] text-zinc-100 focus:border-sky-500/60 focus:outline-none"
                            >
                              <option value="">Общий зал</option>
                              {session.rooms.map((r) => (
                                <option key={r.id} value={r.id}>
                                  {r.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="border-t border-white/[0.08] bg-[#12151C] p-3 space-y-2 shrink-0">
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="breakout-add-room-btn"
                disabled={isBusy || session.rooms.length >= 20}
                onClick={() => void runAction("add-room", () => onAddRoom())}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#222630] px-3 py-2 text-xs font-medium text-zinc-100 hover:bg-[#2C313E] disabled:opacity-40 transition cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Зал
              </button>
              <button
                type="button"
                data-testid="breakout-recreate-btn"
                disabled={isBusy}
                onClick={() => setRecreating(true)}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#222630] px-3 py-2 text-xs font-medium text-zinc-100 hover:bg-[#2C313E] disabled:opacity-40 transition cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Пересоздать
              </button>
            </div>
            <button
              type="button"
              data-testid="breakout-open-all-btn"
              disabled={isBusy || session.rooms.length === 0}
              onClick={() => void runAction("open-all", onOpenAllRooms)}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 transition cursor-pointer"
            >
              {effectiveBusy === "open-all" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Открыть все залы
            </button>
          </div>
        </>
      )}

      {/* OPEN / CLOSING VIEW (Manager) */}
      {showOpenView && session && (
        <>
          <div className="lsm-scroll flex-1 overflow-y-auto p-3 space-y-3">
            {(recordingActive || agentActive) && (
              <div
                data-testid="breakout-recording-notice"
                className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>
                  Запись и «Плюшкин» работают только в общем зале; в залах STT приостанавливается.
                </span>
              </div>
            )}

            {openHelpRequests.length > 0 && (
              <div
                data-testid="breakout-help-strip"
                className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-950/45 p-2.5"
              >
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-200">
                  <HandHelping className="h-3.5 w-3.5 text-amber-400" />
                  Запросы помощи ({openHelpRequests.length})
                </div>
                {openHelpRequests.map((req) => (
                  <div
                    key={req.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/25 bg-[#18191B] px-2.5 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-white">{req.requesterName}</div>
                      <div className="truncate text-[11px] text-amber-200">{req.roomName}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        data-testid={`breakout-help-join-${req.id}`}
                        disabled={isBusy}
                        onClick={() => void runAction(`join-${req.roomId}`, () => onJoinRoom(req.roomId))}
                        className="rounded-lg bg-amber-500 px-2 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
                      >
                        Войти в зал
                      </button>
                      <button
                        type="button"
                        data-testid={`breakout-help-resolve-${req.id}`}
                        disabled={isBusy}
                        onClick={() => void runAction(`resolve-${req.id}`, () => onResolveHelp(req.id))}
                        className="rounded-lg border border-white/10 bg-[#222630] px-2 py-1 text-[11px] text-zinc-300 hover:bg-[#2C313E] disabled:opacity-50 cursor-pointer"
                      >
                        Скрыть
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Main Room Card */}
            {(() => {
              const inMain = session.participants.filter((p) => p.currentRoomId === null);
              return (
                <div
                  data-testid="breakout-main-room-card"
                  className="rounded-xl border border-white/[0.08] bg-[#18191B] overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <Users className="h-3.5 w-3.5 text-emerald-400" />
                      <span className="text-xs font-semibold text-white">Общий зал</span>
                      <span className="rounded-full bg-[#222630] px-2 py-0.5 text-[10px] font-semibold tabular-nums text-zinc-300">
                        {inMain.length}
                      </span>
                    </div>
                    {activeBreakoutRoomId !== null ? (
                      <button
                        type="button"
                        data-testid="breakout-join-main-btn"
                        disabled={isBusy}
                        onClick={() => void runAction("join-main", () => onJoinRoom(null))}
                        className="rounded-lg border border-white/12 bg-[#222630] px-2.5 py-1 text-[11px] font-medium text-zinc-100 hover:bg-[#2C313E] disabled:opacity-40 cursor-pointer"
                      >
                        Войти
                      </button>
                    ) : (
                      <span className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
                        Вы здесь
                      </span>
                    )}
                  </div>

                  {inMain.length === 0 ? (
                    <div className="px-3 py-2 text-[11px] text-zinc-500">Сейчас никого нет</div>
                  ) : (
                    <div className="divide-y divide-white/[0.05]">
                      {inMain.map((p) => {
                        const assignedRoom = p.assignedRoomId
                          ? roomsById.get(p.assignedRoomId)
                          : undefined;
                        return (
                          <div
                            key={p.identity}
                            className="flex items-center justify-between gap-2 px-3 py-2"
                          >
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span
                                className={`h-2 w-2 shrink-0 rounded-full ${
                                  p.isConnected ? "bg-emerald-400" : "bg-zinc-500"
                                }`}
                              />
                              <span className="truncate text-xs text-zinc-100">{p.displayName}</span>
                              <ParticipantBadges participant={p} />
                            </div>

                            {p.assignedRoomId === null ? (
                              <select
                                data-testid={`breakout-move-select-${p.identity}`}
                                disabled={isBusy}
                                value=""
                                onChange={(e) => {
                                  const target = e.target.value || null;
                                  void runAction(`move-${p.identity}`, () =>
                                    onAssignParticipant(p.identity, target),
                                  );
                                }}
                                className="max-w-[130px] shrink-0 rounded-lg border border-white/12 bg-[#222630] px-2 py-1 text-[11px] text-zinc-100 focus:border-sky-500/60 focus:outline-none"
                              >
                                <option value="">Общий зал</option>
                                {session.rooms.map((r) => (
                                  <option key={r.id} value={r.id}>
                                    {r.name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="shrink-0 text-[10px] text-amber-300/90">
                                → {assignedRoom?.name ?? "Зал"}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Breakout Room Cards */}
            <div className="space-y-2.5">
              {session.rooms.map((room, index) => {
                const roomParticipants = session.participants.filter(
                  (p) => p.currentRoomId === room.id || p.assignedRoomId === room.id,
                );
                const isHere = activeBreakoutRoomId === room.id;

                return (
                  <div
                    key={room.id}
                    data-testid={`breakout-room-card-${index}`}
                    className="rounded-xl border border-white/[0.08] bg-[#18191B] overflow-hidden"
                  >
                    {renderRoomHeader(
                      room,
                      index,
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-full bg-[#222630] px-2 py-0.5 text-[10px] font-semibold tabular-nums text-zinc-300">
                          {room.connectedIdentities.length}/{room.assignedIdentities.length}
                        </span>
                        {isHere ? (
                          <span
                            data-testid={`breakout-current-room-badge-${index}`}
                            className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-200"
                          >
                            Вы здесь
                          </span>
                        ) : (
                          <button
                            type="button"
                            data-testid={`breakout-join-room-${index}`}
                            disabled={isBusy}
                            onClick={() => void runAction(`join-${room.id}`, () => onJoinRoom(room.id))}
                            className="rounded-lg bg-sky-600/90 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500 disabled:opacity-40 cursor-pointer"
                          >
                            Войти
                          </button>
                        )}
                      </div>,
                    )}

                    {roomParticipants.length === 0 ? (
                      <div className="px-3 py-2 text-[11px] text-zinc-500">Пусто</div>
                    ) : (
                      <div className="divide-y divide-white/[0.05]">
                        {roomParticipants.map((p) => {
                          const isConnectedHere = p.currentRoomId === room.id && p.isConnected;
                          const dotClass = isConnectedHere
                            ? "bg-emerald-400"
                            : p.isConnected
                              ? "bg-amber-400"
                              : "bg-zinc-500";
                          const ownsMoveSelect =
                            p.currentRoomId === room.id ||
                            (p.currentRoomId === null && p.assignedRoomId === room.id);
                          const currentOtherRoom =
                            p.currentRoomId && p.currentRoomId !== room.id
                              ? roomsById.get(p.currentRoomId)
                              : undefined;
                          const selectVal =
                            p.currentRoomId === room.id
                              ? (p.assignedRoomId ?? room.id)
                              : room.id;

                          return (
                            <div
                              key={p.identity}
                              className="flex items-center justify-between gap-2 px-3 py-2"
                            >
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span
                                  className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`}
                                  title={
                                    isConnectedHere
                                      ? "Подключён в этом зале"
                                      : p.isConnected
                                        ? "В другом зале / переходит"
                                        : "Не в сети"
                                  }
                                />
                                <span className="truncate text-xs text-zinc-100">
                                  {p.displayName}
                                </span>
                                <ParticipantBadges participant={p} />
                              </div>

                              {ownsMoveSelect ? (
                                <select
                                  data-testid={`breakout-move-select-${p.identity}`}
                                  disabled={isBusy}
                                  value={selectVal}
                                  onChange={(e) => {
                                    const target = e.target.value || null;
                                    void runAction(`move-${p.identity}`, () =>
                                      onAssignParticipant(p.identity, target),
                                    );
                                  }}
                                  className="max-w-[130px] shrink-0 rounded-lg border border-white/12 bg-[#222630] px-2 py-1 text-[11px] text-zinc-100 focus:border-sky-500/60 focus:outline-none"
                                >
                                  <option value="">Общий зал</option>
                                  {session.rooms.map((r) => (
                                    <option key={r.id} value={r.id}>
                                      {r.name}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="shrink-0 text-[10px] text-zinc-400">
                                  в «{currentOtherRoom?.name ?? "другом зале"}»
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Broadcast Form */}
            <form
              onSubmit={(e) => void handleBroadcastSubmit(e)}
              className="rounded-xl border border-white/[0.08] bg-[#18191B] p-2.5 space-y-2"
            >
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                <Megaphone className="h-3.5 w-3.5 text-sky-400" />
                <span>Объявление во все залы</span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  maxLength={500}
                  data-testid="breakout-broadcast-input"
                  disabled={isBusy}
                  value={broadcastDraft}
                  onChange={(e) => setBroadcastDraft(e.target.value)}
                  placeholder="Сообщение для всех участников..."
                  className="min-w-0 flex-1 rounded-lg border border-white/12 bg-[#222630] px-2.5 py-1.5 text-xs text-white placeholder:text-zinc-500 focus:border-sky-500/60 focus:outline-none"
                />
                <button
                  type="submit"
                  data-testid="breakout-broadcast-send-btn"
                  disabled={isBusy || !broadcastDraft.trim()}
                  aria-label="Отправить объявление"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-600 text-white hover:bg-sky-500 disabled:opacity-40 transition cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </div>
            </form>

            <BreakoutOptionsAccordion
              expanded={optionsExpanded}
              onToggle={() => setOptionsExpanded((prev) => !prev)}
              disabled={isBusy}
              allowSelfSelect={session.allowSelfSelect}
              allowReturnToMain={session.allowReturnToMain}
              autoMoveParticipants={session.autoMoveParticipants}
              durationMinutes={session.durationMinutes}
              countdownSeconds={session.countdownSeconds}
              onChangeAllowSelfSelect={(val) =>
                void runAction("options", () => onUpdateOptions({ allowSelfSelect: val }))
              }
              onChangeAllowReturnToMain={(val) =>
                void runAction("options", () => onUpdateOptions({ allowReturnToMain: val }))
              }
              onChangeAutoMove={(val) =>
                void runAction("options", () => onUpdateOptions({ autoMoveParticipants: val }))
              }
              onChangeDurationMinutes={(val) =>
                void runAction("options", () => onUpdateOptions({ durationMinutes: val }))
              }
              onChangeCountdownSeconds={(val) =>
                void runAction("options", () => onUpdateOptions({ countdownSeconds: val }))
              }
            />
          </div>

          <div className="border-t border-white/[0.08] bg-[#12151C] p-3 space-y-2 shrink-0">
            <button
              type="button"
              data-testid="breakout-add-room-btn"
              disabled={isBusy || session.rooms.length >= 20}
              onClick={() => void runAction("add-room", () => onAddRoom())}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#222630] px-3 py-2 text-xs font-medium text-zinc-100 hover:bg-[#2C313E] disabled:opacity-40 transition cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Зал
            </button>

            {session.status === "open" ? (
              <button
                type="button"
                data-testid="breakout-close-all-btn"
                disabled={isBusy}
                onClick={() => void runAction("close-all", () => onCloseAllRooms(false))}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50 transition cursor-pointer"
              >
                {effectiveBusy === "close-all" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Закрыть все залы
              </button>
            ) : (
              <div className="space-y-1.5">
                <div className="text-center text-[11px] font-medium text-amber-300">
                  Закрытие через{" "}
                  <span className="font-mono font-semibold tabular-nums">
                    {activeCountdown ?? "00:00"}
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="breakout-close-now-btn"
                  disabled={isBusy}
                  onClick={() => void runAction("close-now", () => onCloseAllRooms(true))}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50 transition cursor-pointer"
                >
                  {effectiveBusy === "close-now" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Закрыть немедленно
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {/* PARTICIPANT VIEW */}
      {!canManage && (
        <div className="lsm-scroll flex-1 overflow-y-auto p-3.5 space-y-3">
          {!session || session.status === "closed" || session.status === "draft" ? (
            <div
              data-testid="breakout-participant-empty"
              className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-white/[0.07] bg-[#18191B] px-4 py-8 text-center"
            >
              <Layers className="h-6 w-6 text-zinc-500" />
              <div className="text-xs font-medium text-zinc-300">
                Сессионные залы сейчас закрыты
              </div>
              <div className="text-[11px] text-zinc-500">
                Организатор может открыть залы и распределить участников в любой момент.
              </div>
            </div>
          ) : (
            <>
              {(() => {
                const currentRoom = activeBreakoutRoomId
                  ? roomsById.get(activeBreakoutRoomId)
                  : undefined;
                const assignedRoom = myAssignedRoomId ? roomsById.get(myAssignedRoomId) : undefined;
                const hasOpenHelpHere = Boolean(
                  activeBreakoutRoomId &&
                    openHelpRequests.some((req) => req.roomId === activeBreakoutRoomId),
                );
                const myParticipantRow = session.participants.find(
                  (p) => p.identity === myIdentity,
                );

                return (
                  <div
                    data-testid="breakout-participant-current-card"
                    className="rounded-xl border border-white/[0.08] bg-[#18191B] p-3.5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-[11px] text-zinc-400">Вы сейчас</div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold text-white">
                          <DoorOpen className="h-4 w-4 text-sky-400" />
                          <span>{currentRoom ? currentRoom.name : "Общий зал"}</span>
                        </div>
                      </div>
                      {activeCountdown && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-[#222630] px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-zinc-200">
                          <Clock className="h-3 w-3" />
                          {activeCountdown}
                        </span>
                      )}
                    </div>

                    {myAssignedRoomId && activeBreakoutRoomId !== myAssignedRoomId && (
                      <button
                        type="button"
                        data-testid="breakout-enter-assigned-btn"
                        disabled={isBusy}
                        onClick={() =>
                          void runAction("enter-assigned", () => onJoinRoom(myAssignedRoomId))
                        }
                        className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 transition cursor-pointer"
                      >
                        <DoorOpen className="h-4 w-4" />
                        Перейти в назначенный зал
                        {assignedRoom ? ` (${assignedRoom.name})` : ""}
                      </button>
                    )}

                    {activeBreakoutRoomId !== null && (
                      <div className="flex flex-col gap-2 pt-1">
                        <button
                          type="button"
                          data-testid="breakout-ask-help-btn"
                          disabled={isBusy || hasOpenHelpHere}
                          onClick={() => void runAction("help", onRequestHelp)}
                          className="flex w-full items-center justify-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/15 px-3 py-2 text-xs font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-50 transition cursor-pointer"
                        >
                          <HandHelping className="h-4 w-4" />
                          {hasOpenHelpHere ? "Ведущий приглашён в зал" : "Позвать ведущего"}
                        </button>

                        {(session.allowReturnToMain || session.status === "closing") && (
                          <button
                            type="button"
                            data-testid="breakout-return-main-btn"
                            disabled={isBusy}
                            onClick={() => void runAction("return-main", () => onJoinRoom(null))}
                            className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#222630] px-3 py-2 text-xs font-medium text-zinc-100 hover:bg-[#2C313E] disabled:opacity-50 transition cursor-pointer"
                          >
                            <ArrowLeft className="h-4 w-4" />
                            Вернуться в общий зал
                          </button>
                        )}
                      </div>
                    )}

                    {!session.allowSelfSelect && !myAssignedRoomId && !myParticipantRow?.assignedRoomId && (
                      <div className="text-[11px] text-zinc-400">
                        Ожидайте распределения организатором в один из сессионных залов.
                      </div>
                    )}
                  </div>
                );
              })()}

              {session.allowSelfSelect && (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Доступные залы
                  </div>
                  <div className="space-y-1.5">
                    {session.rooms.map((room, index) => {
                      const isHere = activeBreakoutRoomId === room.id;
                      return (
                        <div
                          key={room.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#18191B] px-3 py-2.5"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-white">
                              {room.name}
                            </div>
                            <div className="text-[11px] text-zinc-400">
                              Участников: {room.connectedIdentities.length}
                            </div>
                          </div>
                          {isHere ? (
                            <span className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-200">
                              Вы здесь
                            </span>
                          ) : (
                            <button
                              type="button"
                              data-testid={`breakout-self-join-${index}`}
                              disabled={isBusy}
                              onClick={() =>
                                void runAction(`self-join-${room.id}`, () => onJoinRoom(room.id))
                              }
                              className="shrink-0 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 transition cursor-pointer"
                            >
                              Войти
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </aside>
  );
}
