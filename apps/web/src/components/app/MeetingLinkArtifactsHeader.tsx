import {
  formatDurationRu,
  type MeetingLinkArtifactsDTO,
  type PublicUser,
} from "@lsm/shared/client";
import { ArrowLeft, CalendarClock, Check, Copy, Lock, LogIn, Video } from "lucide-react";

export function MeetingLinkArtifactsErrorView({
  error,
  user,
  onBack,
  onSwitchEmployeeLogin,
}: {
  error: string | null;
  user: PublicUser | null;
  onBack: () => void;
  onSwitchEmployeeLogin?: () => void;
}) {
  return (
    <div
      data-testid="meeting-link-artifacts-error"
      className="flex min-h-screen items-center justify-center bg-canvas p-4 text-slate-100"
    >
      <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-surface p-7 text-center shadow-2xl space-y-4">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-500/35 bg-amber-500/15 text-amber-400">
          <Lock className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-semibold text-white">Материалы встречи недоступны</h1>
        <p className="text-sm text-rose-300">{error || "Не удалось открыть материалы встречи"}</p>
        <div className="flex flex-col gap-2 pt-1">
          {!user && onSwitchEmployeeLogin && (
            <button
              type="button"
              data-testid="artifacts-switch-employee-login-btn"
              onClick={onSwitchEmployeeLogin}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-hover transition cursor-pointer"
            >
              <LogIn className="h-4 w-4" />
              Войти как сотрудник
            </button>
          )}
          <button
            type="button"
            onClick={onBack}
            className="w-full rounded-xl border border-white/10 bg-surface-elevated px-4 py-2 text-sm font-medium text-slate-200 hover:bg-surface-hover transition cursor-pointer"
          >
            {user ? "Вернуться к встречам" : "На главную"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function MeetingLinkArtifactsHeader({
  meeting,
  user,
  copied,
  onBack,
  onCopyLink,
  onSwitchEmployeeLogin,
  formatDateTimeRu,
}: {
  meeting: MeetingLinkArtifactsDTO["meeting"];
  user: PublicUser | null;
  copied: boolean;
  onBack: () => void;
  onCopyLink: () => void;
  onSwitchEmployeeLogin?: () => void;
  formatDateTimeRu: (iso: string) => string;
}) {
  return (
    <header className="shrink-0 border-b border-white/[0.07] bg-surface-subtle px-4 py-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <button
            type="button"
            data-testid="meeting-link-artifacts-back-btn"
            onClick={onBack}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.09] bg-surface-elevated px-2.5 text-xs font-medium text-slate-200 hover:bg-surface-hover transition cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {user ? "К встречам" : "Назад"}
          </button>
          {!user && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-400">
              <Video className="h-4 w-4" />
              LSM.Comms
            </span>
          )}
          <h1 className="truncate text-sm sm:text-base font-semibold text-white">
            {meeting.title}
          </h1>
          <span
            data-testid="meeting-link-ended-badge"
            className="inline-flex items-center rounded-full border border-white/[0.12] bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-slate-300"
          >
            Встреча завершена
          </span>
          {meeting.scheduledAt && (
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-200">
              <CalendarClock className="h-3 w-3" />
              {formatDateTimeRu(meeting.scheduledAt)} ({formatDurationRu(meeting.durationMinutes)})
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCopyLink}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.09] bg-surface-elevated px-2.5 text-xs font-medium text-slate-200 hover:bg-surface-hover transition cursor-pointer"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-slate-400" />
            )}
            <span className="hidden sm:inline">{copied ? "Скопировано" : "Ссылка"}</span>
          </button>
          {!user && onSwitchEmployeeLogin && (
            <button
              type="button"
              data-testid="artifacts-header-login-btn"
              onClick={onSwitchEmployeeLogin}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover transition cursor-pointer"
            >
              <LogIn className="h-3.5 w-3.5" />
              Войти как сотрудник
            </button>
          )}
        </div>
      </div>
      {meeting.description && (
        <p className="text-xs text-slate-400 line-clamp-2">{meeting.description}</p>
      )}
    </header>
  );
}
