import { type PublicUser, parseGroupInvitePath } from "@lsm/shared/client";
import { Link2, Loader2, Lock, Video } from "lucide-react";
import { type FormEvent, lazy, Suspense, useState } from "react";
import type { api } from "../../api";
import type { PreJoinMediaConfig } from "../../lib/mediaPrefs";

export type ExternalInviteInfo = Awaited<ReturnType<typeof api.getExternalInvite>>;
export type PublicMeetingInfo = Awaited<ReturnType<typeof api.getPublicMeeting>>["meeting"];

import type { LobbyWaitingState } from "../../hooks/useDirectCalls";
import type { PreJoinMeetingTarget } from "../../hooks/useMeetingsDomain";

export { MessageNotificationToastCard } from "../MessageNotificationToastCard";

const PreJoinScreen = lazy(() =>
  import("../PreJoinScreen").then((m) => ({ default: m.PreJoinScreen })),
);
const MeetingLinkArtifactsPage = lazy(() =>
  import("./MeetingLinkArtifactsPage").then((m) => ({ default: m.MeetingLinkArtifactsPage })),
);

export type NavSection =
  | "chats"
  | "contacts"
  | "meetings"
  | "calendar"
  | "mail"
  | "whiteboards"
  | "admin";

export function getGuestSlugFromUrl(): string | null {
  return window.location.pathname.match(/^\/m\/([a-z0-9-]+)$/i)?.[1] ?? null;
}

export function getWhiteboardSlugFromUrl(): string | null {
  return window.location.pathname.match(/^\/b\/([a-z0-9-]+)$/i)?.[1] ?? null;
}

/** `/join/:code` or `/group-invite/:code` → group/channel invite code (Telegram-style links). */
export function getGroupInviteCodeFromUrl(): string | null {
  return parseGroupInvitePath(window.location.pathname);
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

export const LoadingScreen = ({ text }: { text: string }) => (
  <div className="flex min-h-screen items-center justify-center bg-canvas p-4 text-slate-300">
    <div className="inline-flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-surface px-5 py-4 text-sm">
      <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
      {text}
    </div>
  </div>
);

export function SessionRestoreErrorScreen(props: {
  error: string;
  retrying: boolean;
  onRetry: () => void;
  onSignOut: () => void;
}) {
  return (
    <div
      data-testid="session-restore-error"
      className="flex min-h-screen items-center justify-center bg-canvas p-5 text-slate-100"
    >
      <div className="w-full max-w-[400px] space-y-4 rounded-xl border border-white/[0.08] bg-surface p-7 text-center shadow-xl">
        <h1 className="text-base font-semibold text-white">Нет связи с сервером</h1>
        <p className="text-xs leading-relaxed text-slate-300">
          Не удалось проверить сохранённую сессию. Авторизация сохранена — повторите подключение.
        </p>
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {props.error}
        </p>
        <button
          type="button"
          data-testid="session-restore-retry-btn"
          disabled={props.retrying}
          onClick={props.onRetry}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[var(--lsm-accent)] px-4 text-sm font-medium text-white hover:bg-[var(--lsm-accent-hover)] disabled:opacity-60 transition cursor-pointer"
        >
          {props.retrying && <Loader2 className="h-4 w-4 animate-spin" />}
          Повторить
        </button>
        <button
          type="button"
          data-testid="session-restore-signout-btn"
          onClick={props.onSignOut}
          className="w-full rounded-lg py-1.5 text-xs text-slate-400 hover:text-slate-200 transition cursor-pointer"
        >
          Войти в другой аккаунт
        </button>
      </div>
    </div>
  );
}

export function LazySpin({
  full = true,
  tone = "text-sky-400",
}: {
  full?: boolean;
  tone?: string;
}) {
  return (
    <div
      className={`${full ? "flex h-full flex-1 min-h-0 bg-canvas" : "flex flex-1 p-4"} items-center justify-center text-slate-400`}
    >
      <Loader2 className={`h-5 w-5 animate-spin ${tone}`} />
    </div>
  );
}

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
          meetingStatus={preJoinMeeting.status}
          scheduledAt={preJoinMeeting.scheduledAt}
          durationMinutes={preJoinMeeting.durationMinutes}
          timezone={preJoinMeeting.timezone}
          recurrence={preJoinMeeting.recurrence}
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
    if (guestMeetingInfo.status === "ended") {
      return (
        <Suspense fallback={<LoadingScreen text="Загрузка материалов встречи..." />}>
          <MeetingLinkArtifactsPage
            slug={guestSlug}
            token={token}
            user={user}
            onBack={onClearGuestSlug}
          />
        </Suspense>
      );
    }
    return (
      <Suspense fallback={<PreJoinFallback />}>
        <PreJoinScreen
          isGuest={false}
          allowMemeBackgrounds={!isExternalUser}
          meetingTitle={guestMeetingInfo.title}
          meetingSlug={guestMeetingInfo.inviteSlug}
          meetingStatus={guestMeetingInfo.status}
          scheduledAt={guestMeetingInfo.scheduledAt}
          durationMinutes={guestMeetingInfo.durationMinutes}
          timezone={guestMeetingInfo.timezone}
          recurrence={guestMeetingInfo.recurrence}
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
    if (guestMeetingInfo?.status === "ended") {
      return (
        <Suspense fallback={<LoadingScreen text="Загрузка материалов встречи..." />}>
          <MeetingLinkArtifactsPage
            slug={guestSlug}
            token={null}
            user={null}
            onBack={onClearGuestSlug}
            onSwitchEmployeeLogin={onSwitchEmployeeLogin}
          />
        </Suspense>
      );
    }
    return (
      <Suspense fallback={<PreJoinFallback />}>
        <PreJoinScreen
          isGuest
          allowMemeBackgrounds={false}
          meetingTitle={guestMeetingInfo?.title ?? `Встреча ${guestSlug}`}
          meetingSlug={guestSlug}
          meetingStatus={guestMeetingInfo?.status}
          scheduledAt={guestMeetingInfo?.scheduledAt}
          durationMinutes={guestMeetingInfo?.durationMinutes}
          timezone={guestMeetingInfo?.timezone}
          recurrence={guestMeetingInfo?.recurrence}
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

export { EmployeeAuthScreen } from "./EmployeeAuthScreen";
