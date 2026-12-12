import type { PublicUser } from "@lsm/shared/client";
import { Link2, Loader2, Lock, Shield, Video, X } from "lucide-react";
import { type FormEvent, lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { api } from "../../api";
import type { PreJoinMediaConfig } from "../../lib/mediaPrefs";

export type ExternalInviteInfo = Awaited<ReturnType<typeof api.getExternalInvite>>;
export type PublicMeetingInfo = Awaited<ReturnType<typeof api.getPublicMeeting>>["meeting"];

import type { LobbyWaitingState } from "../../hooks/useDirectCalls";
import type { PreJoinMeetingTarget } from "../../hooks/useMeetingsDomain";
import type { MessageNotificationToast } from "../../hooks/useMessengerDomain";
import { getAvatarGradient, getInitials } from "../../lib/uiHelpers";
import { LsmLogoMark } from "../LsmLogoMark";

const PreJoinScreen = lazy(() =>
  import("../PreJoinScreen").then((m) => ({ default: m.PreJoinScreen })),
);
const MESSAGE_TOAST_DURATION_MS = 7500;

export type NavSection = "chats" | "contacts" | "meetings" | "calendar" | "mail" | "admin";

export function getGuestSlugFromUrl(): string | null {
  return window.location.pathname.match(/^\/m\/([a-z0-9-]+)$/i)?.[1] ?? null;
}

export function getExternalInviteTokenFromUrl(): string | null {
  const m = window.location.pathname.match(/^\/chat-invite\/([^/]+)$/i);
  if (!m?.[1]) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

export function MessageNotificationToastCard({
  toast,
  onOpen,
  onDismiss,
}: {
  toast: MessageNotificationToast;
  onOpen: (t: MessageNotificationToast) => void;
  onDismiss: (id: string) => void;
}) {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const remRef = useRef(MESSAGE_TOAST_DURATION_MS);
  const startedRef = useRef(0);
  const pausedRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const clearTimer = useCallback(() => {
    if (timerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);
  const schedule = useCallback(() => {
    clearTimer();
    if (pausedRef.current || typeof window === "undefined") return;
    startedRef.current = Date.now();
    timerRef.current = window.setTimeout(
      () => {
        timerRef.current = null;
        onDismissRef.current(toast.id);
      },
      Math.max(0, remRef.current),
    );
  }, [clearTimer, toast.id]);

  const toastVersion = `${toast.createdAt}:${toast.preview}`;
  const lastVersionRef = useRef<string | null>(null);
  useEffect(() => {
    if (lastVersionRef.current !== toastVersion) {
      lastVersionRef.current = toastVersion;
    }
    remRef.current = MESSAGE_TOAST_DURATION_MS;
    schedule();
    return clearTimer;
  }, [clearTimer, schedule, toastVersion]);
  const pause = useCallback(() => {
    if (pausedRef.current) return;
    pausedRef.current = true;
    if (startedRef.current > 0)
      remRef.current = Math.max(500, remRef.current - (Date.now() - startedRef.current));
    clearTimer();
  }, [clearTimer]);
  const resume = useCallback(() => {
    if (!pausedRef.current) return;
    pausedRef.current = false;
    schedule();
  }, [schedule]);

  return (
    <output
      data-testid="message-notification-toast"
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocusCapture={pause}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) resume();
      }}
      className="animate-lsm-toast-in pointer-events-auto relative overflow-hidden flex items-start gap-3 rounded-2xl border border-sky-500/40 bg-surface/98 p-3.5 pl-4 text-slate-100 shadow-2xl backdrop-blur-md transition hover:border-sky-400/65"
    >
      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-[var(--lsm-accent)]" />
      <button
        type="button"
        onClick={() => onOpen(toast)}
        className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
      >
        <div
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-xs font-semibold text-white ${getAvatarGradient(toast.conversationTitle)}`}
        >
          {getInitials(toast.conversationTitle)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-sm font-semibold text-slate-100">
              {toast.conversationTitle}
            </span>
            <span className="shrink-0 rounded-full bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
              новое
            </span>
          </div>
          <div className="mt-0.5 line-clamp-2 text-xs leading-snug text-slate-300 break-words">
            {toast.senderName !== toast.conversationTitle ? (
              <>
                <span className="font-semibold text-slate-200">{toast.senderName}: </span>
                {toast.preview}
              </>
            ) : (
              toast.preview
            )}
          </div>
          <div className="mt-1.5">
            <span className="inline-flex items-center rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300">
              Перейти к чату
            </span>
          </div>
        </div>
      </button>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="Скрыть уведомление"
        className="shrink-0 rounded-full p-1 text-slate-400 hover:bg-white/10 hover:text-slate-100"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </output>
  );
}

export const LoadingScreen = ({ text }: { text: string }) => (
  <div className="flex min-h-screen items-center justify-center bg-canvas p-4 text-slate-300">
    <div className="inline-flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-surface px-5 py-4 text-sm">
      <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
      {text}
    </div>
  </div>
);

function PreJoinFallback() {
  return <LoadingScreen text="Загрузка экрана подключения..." />;
}

export function LobbyWaitingScreen({
  lobbyWaiting,
  onCancel,
}: {
  lobbyWaiting: LobbyWaitingState;
  onCancel: () => void;
}) {
  return (
    <div
      data-testid="guest-waiting-room"
      className="flex min-h-screen items-center justify-center bg-canvas p-4 text-slate-100"
    >
      <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-surface p-8 text-center shadow-2xl space-y-5">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-sky-500/30 bg-sky-500/10 text-sky-400">
          <Loader2 className="h-7 w-7 animate-spin" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-xl font-semibold text-white">{lobbyWaiting.meeting.title}</h1>
          <p className="text-sm text-slate-300">Ожидаем допуска организатором...</p>
        </div>
        <p className="text-xs text-slate-400">
          Как только организатор примет запрос, вы автоматически подключитесь к встрече с выбранными
          настройками камеры и микрофона.
        </p>
        <button
          type="button"
          onClick={onCancel}
          className="w-full rounded-xl border border-white/10 bg-surface-elevated px-4 py-2.5 text-sm font-medium text-slate-200 hover:bg-surface-elevated transition cursor-pointer"
        >
          Отменить
        </button>
      </div>
    </div>
  );
}

export function GuestMeetingEntryView(props: {
  user: PublicUser | null;
  token: string | null;
  isExternalUser: boolean;
  preJoinMeeting: PreJoinMeetingTarget | null;
  guestSlug: string | null;
  guestLoading: boolean;
  guestMeetingInfo: PublicMeetingInfo | null;
  guestError: string | null;
  guestWantsEmployeeLogin: boolean;
  joiningMeeting: boolean;
  joinError: string | null;
  joiningGuest: boolean;
  lobbyRejectedReason: string | null;
  onClearPreJoin: () => void;
  onEmployeeJoin: (cfg: PreJoinMediaConfig, meetingId: string) => Promise<void>;
  onClearGuestSlug: () => void;
  onSwitchEmployeeLogin: () => void;
  onGuestJoin: (cfg: PreJoinMediaConfig, name?: string) => Promise<void>;
}) {
  const {
    user,
    token,
    isExternalUser,
    preJoinMeeting,
    guestSlug,
    guestLoading,
    guestMeetingInfo,
    guestError,
    guestWantsEmployeeLogin,
    joiningMeeting,
    joinError,
    joiningGuest,
    lobbyRejectedReason,
    onClearPreJoin,
    onEmployeeJoin,
    onClearGuestSlug,
    onSwitchEmployeeLogin,
    onGuestJoin,
  } = props;

  if (preJoinMeeting && user && token) {
    return (
      <Suspense fallback={<PreJoinFallback />}>
        <PreJoinScreen
          isGuest={false}
          allowMemeBackgrounds={!isExternalUser}
          meetingTitle={preJoinMeeting.title}
          meetingSlug={preJoinMeeting.inviteSlug}
          lobbyEnabled={preJoinMeeting.lobbyEnabled}
          initialDisplayName={user.displayName}
          error={joinError}
          joining={joiningMeeting}
          onBack={onClearPreJoin}
          onJoin={(cfg) => onEmployeeJoin(cfg, preJoinMeeting.id)}
        />
      </Suspense>
    );
  }

  if (guestSlug && user && token) {
    if (guestLoading) return <LoadingScreen text="Загрузка встречи..." />;
    if (!guestMeetingInfo)
      return (
        <div className="flex min-h-screen items-center justify-center bg-canvas p-4 text-slate-100">
          <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-surface p-6 text-center shadow-xl space-y-4">
            <h1 className="text-lg font-semibold text-white">Встреча недоступна</h1>
            <p className="text-sm text-rose-300">{guestError || "Встреча не найдена"}</p>
            <button
              type="button"
              onClick={onClearGuestSlug}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover transition"
            >
              Вернуться к встречам
            </button>
          </div>
        </div>
      );
    return (
      <Suspense fallback={<PreJoinFallback />}>
        <PreJoinScreen
          isGuest={false}
          allowMemeBackgrounds={!isExternalUser}
          meetingTitle={guestMeetingInfo.title}
          meetingSlug={guestMeetingInfo.inviteSlug}
          lobbyEnabled={guestMeetingInfo.lobbyEnabled}
          initialDisplayName={user.displayName}
          error={joinError}
          joining={joiningMeeting}
          onBack={onClearGuestSlug}
          onJoin={(cfg) => onEmployeeJoin(cfg, guestMeetingInfo.id)}
        />
      </Suspense>
    );
  }

  if (guestSlug && !user && !guestWantsEmployeeLogin) {
    if (guestLoading) return <LoadingScreen text="Загрузка встречи..." />;
    if (!guestMeetingInfo && guestError)
      return (
        <div className="flex min-h-screen items-center justify-center bg-canvas p-4 text-slate-100">
          <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-surface p-6 text-center shadow-xl space-y-3">
            <div className="inline-flex items-center gap-2 text-sky-400">
              <Video className="h-5 w-5" />
              <span className="text-sm font-semibold">LSM.Comms</span>
            </div>
            <h1 className="text-lg font-semibold text-white">Встреча не найдена</h1>
            <p className="text-sm text-rose-300">{guestError}</p>
          </div>
        </div>
      );
    if (guestMeetingInfo && !guestMeetingInfo.allowExternalGuests)
      return (
        <div
          data-testid="guest-external-disabled-screen"
          className="flex min-h-screen items-center justify-center bg-canvas p-4 text-slate-100"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-surface p-7 text-center shadow-2xl space-y-5">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-500/35 bg-amber-500/15 text-amber-400">
              <Lock className="h-7 w-7" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-semibold text-white">{guestMeetingInfo.title}</h1>
              <p className="text-sm text-amber-300">
                Подключение внешних участников отключено организатором
              </p>
              {guestMeetingInfo.description && (
                <p className="pt-1 text-xs text-slate-400">{guestMeetingInfo.description}</p>
              )}
            </div>
            <p className="text-xs text-slate-400">
              Эта встреча доступна только авторизованным сотрудникам компании. Войдите в
              корпоративный аккаунт, чтобы подключиться.
            </p>
            <button
              type="button"
              data-testid="guest-switch-to-employee-login-btn"
              onClick={onSwitchEmployeeLogin}
              className="w-full rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-hover transition"
            >
              Войти как сотрудник
            </button>
          </div>
        </div>
      );
    return (
      <Suspense fallback={<PreJoinFallback />}>
        <PreJoinScreen
          isGuest
          allowMemeBackgrounds={false}
          meetingTitle={guestMeetingInfo?.title ?? `Встреча ${guestSlug}`}
          meetingSlug={guestSlug}
          lobbyEnabled={guestMeetingInfo?.lobbyEnabled}
          error={guestError || lobbyRejectedReason}
          joining={joiningGuest}
          onJoin={onGuestJoin}
        />
      </Suspense>
    );
  }
  return null;
}

export function ExternalInviteScreen(props: {
  inviteLoading: boolean;
  inviteInfo: ExternalInviteInfo | null;
  inviteError: string | null;
  acceptingInvite: boolean;
  onClearInvite: () => void;
  onAcceptInvite: (payload: {
    displayName: string;
    email: string;
    password: string;
    confirm: string;
  }) => Promise<void>;
}) {
  const { inviteLoading, inviteInfo, inviteError, acceptingInvite, onClearInvite, onAcceptInvite } =
    props;
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void onAcceptInvite({ displayName: name, email, password, confirm });
  };
  const inp =
    "w-full rounded-lg border border-white/10 bg-canvas px-3 py-2 text-sm text-slate-100 placeholder-slate-400 focus:border-sky-500 focus:outline-none";

  return (
    <div
      data-testid="external-invite-accept-screen"
      className="flex min-h-screen items-center justify-center bg-canvas p-4 text-slate-100"
    >
      <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-surface p-6 shadow-2xl space-y-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-white shadow-sm shadow-[#3390ec]/25">
            <Link2 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-white">LSM.Comms</h1>
            <p className="text-xs text-slate-400">Приглашение в личный чат 1-на-1</p>
          </div>
        </div>
        {inviteLoading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
            Проверка приглашения...
          </div>
        ) : !inviteInfo?.valid ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-sm text-rose-200">
              {inviteError ||
                inviteInfo?.reason ||
                "Ссылка-приглашение недействительна или срок её действия истёк."}
            </div>
            <button
              type="button"
              onClick={onClearInvite}
              className="w-full rounded-xl border border-white/10 bg-surface-elevated px-4 py-2.5 text-sm font-medium text-slate-200 hover:bg-surface-elevated transition"
            >
              Перейти ко входу
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 space-y-1">
              <div className="text-xs font-medium text-amber-300">
                Вас пригласил(а):{" "}
                <span className="font-semibold text-white">
                  {inviteInfo.inviterName || "Сотрудник компании"}
                </span>
              </div>
              {inviteInfo.label && (
                <div className="text-xs text-slate-200">Тема: {inviteInfo.label}</div>
              )}
              <p className="text-[11px] text-slate-400 pt-0.5">
                Создайте гостевой аккаунт, чтобы начать переписку и звонки 1-на-1.
              </p>
            </div>
            {inviteError && (
              <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200">
                {inviteError}
              </div>
            )}
            <div className="space-y-3">
              <input
                type="text"
                required
                minLength={2}
                data-testid="invite-display-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Имя и фамилия"
                className={inp}
              />
              <input
                type="email"
                required
                data-testid="invite-email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                className={inp}
              />
              <input
                type="password"
                required
                minLength={8}
                data-testid="invite-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Пароль (минимум 8 символов)"
                className={inp}
              />
              <div>
                <input
                  type="password"
                  required
                  minLength={8}
                  data-testid="invite-confirm-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Повторите пароль"
                  className={`w-full rounded-lg border bg-canvas px-3 py-2 text-sm text-slate-100 placeholder-slate-400 focus:outline-none ${confirm && password !== confirm ? "border-rose-500/70 focus:border-rose-500" : "border-white/10 focus:border-sky-500"}`}
                />
                {confirm && password !== confirm && (
                  <p className="mt-1 text-xs text-rose-400">Пароли не совпадают</p>
                )}
              </div>
            </div>
            <button
              type="submit"
              data-testid="invite-accept-submit"
              disabled={acceptingInvite}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 transition"
            >
              {acceptingInvite && <Loader2 className="h-4 w-4 animate-spin" />}Присоединиться к чату
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export function EmployeeAuthScreen(props: {
  oidcEnabled: boolean;
  authError: string | null;
  onClearError: () => void;
  onSubmit: (payload: {
    mode: "login" | "register";
    email: string;
    password: string;
    confirmPassword: string;
    displayName: string;
  }) => Promise<void>;
}) {
  const { oidcEnabled, authError, onClearError, onSubmit } = props;
  const [mode, setMode] = useState<"login" | "register">("login");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const inpCls =
    "h-10 w-full rounded-lg border border-white/[0.12] bg-[var(--lsm-bg)] px-3 text-sm text-slate-100 placeholder-slate-400 focus:border-[var(--lsm-accent)] focus:outline-none transition";

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--lsm-bg)] p-5">
      <div className="w-full max-w-[400px] rounded-xl border border-white/[0.08] bg-[var(--lsm-surface)] p-7 shadow-xl">
        <div className="mb-6 flex items-center gap-3">
          <LsmLogoMark className="h-9 w-9" iconClassName="h-[18px] w-[18px]" />
          <div>
            <h1 className="text-[17px] font-semibold tracking-tight text-white">LSM.Comms</h1>
            <p className="text-xs text-slate-400">Корпоративные коммуникации</p>
          </div>
        </div>
        <div className="lsm-segment-track mb-5 grid grid-cols-2 rounded-lg p-1 text-xs font-medium">
          {(["login", "register"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMode(m);
                setConfirm("");
                onClearError();
              }}
              className={`rounded-md py-1.5 transition ${mode === m ? "lsm-segment-active" : "text-slate-400 hover:text-slate-200"}`}
            >
              {m === "login" ? "Вход" : "Регистрация"}
            </button>
          ))}
        </div>
        {authError && (
          <div
            data-testid="auth-error"
            className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-200"
          >
            {authError}
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onSubmit({ mode, email, password, confirmPassword: confirm, displayName });
          }}
          className="space-y-3.5"
        >
          {mode === "register" && (
            <div className="space-y-1">
              <label
                htmlFor="auth-display-name"
                className="block text-xs font-medium text-slate-300"
              >
                Имя и фамилия
              </label>
              <input
                id="auth-display-name"
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Иван Петров"
                className={inpCls}
              />
            </div>
          )}
          <div className="space-y-1">
            <label htmlFor="auth-email" className="block text-xs font-medium text-slate-300">
              Корпоративный email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.local"
              className={inpCls}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="auth-password" className="block text-xs font-medium text-slate-300">
              Пароль
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={mode === "register" ? 8 : 1}
              data-testid="auth-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === "register" ? "Минимум 8 символов" : "Введите пароль"}
              className={inpCls}
            />
          </div>
          {mode === "register" && (
            <div className="space-y-1">
              <label
                htmlFor="auth-confirm-password"
                className="block text-xs font-medium text-slate-300"
              >
                Повторите пароль
              </label>
              <input
                id="auth-confirm-password"
                type="password"
                required
                minLength={8}
                data-testid="register-confirm-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Повторите пароль"
                className={`h-10 w-full rounded-lg border bg-[var(--lsm-bg)] px-3 text-sm text-slate-100 placeholder-slate-400 focus:outline-none transition ${confirm && password !== confirm ? "border-rose-500/70 focus:border-rose-500" : "border-white/[0.12] focus:border-[var(--lsm-accent)]"}`}
              />
              {confirm && password !== confirm && (
                <p className="mt-1 text-xs text-rose-400">Пароли не совпадают</p>
              )}
            </div>
          )}
          <button
            type="submit"
            className="mt-1 h-10 w-full rounded-lg bg-[var(--lsm-accent)] px-4 text-sm font-medium text-white hover:bg-[var(--lsm-accent-hover)] transition"
          >
            {mode === "register" ? "Создать аккаунт" : "Войти"}
          </button>
        </form>
        {oidcEnabled && (
          <div className="mt-5 border-t border-white/[0.08] pt-4">
            <button
              type="button"
              onClick={() => {
                window.location.href = "/api/v1/auth/oidc/login";
              }}
              className="flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-transparent px-4 text-xs font-medium text-slate-200 hover:bg-white/[0.05] transition"
            >
              <Shield className="h-3.5 w-3.5 text-slate-400" />
              Войти через корпоративный SSO
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
