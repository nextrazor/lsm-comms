import { type ActiveGroupVideoChatDTO, formatVideoChatBanner } from "@lsm/shared/client";
import { PhoneOff, Video } from "lucide-react";
import { useState } from "react";
import { UserAvatar } from "../UserAvatar";

export interface GroupVideoChatBannerProps {
  videoChat: ActiveGroupVideoChatDTO;
  inVideoChat: boolean;
  canEnd: boolean;
  onJoin: () => void;
  onEnd: () => void;
}

const MAX_FACES = 3;

/** Sticky Telegram-style "live video chat" strip under the chat header. */
export function GroupVideoChatBanner({
  videoChat,
  inVideoChat,
  canEnd,
  onJoin,
  onEnd,
}: GroupVideoChatBannerProps) {
  const [confirmEnd, setConfirmEnd] = useState(false);
  const faces = videoChat.participants.slice(0, MAX_FACES);
  const extra = Math.max(0, videoChat.participantCount - faces.length);
  const copy = formatVideoChatBanner(videoChat);

  return (
    <div
      data-testid="group-video-chat-banner"
      className="flex shrink-0 items-center gap-3 border-b border-emerald-500/25 bg-emerald-500/[0.07] px-3 py-2 sm:px-4"
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-500">
        <Video className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="lsm-chip-live shrink-0">
            <span className="lsm-live-dot" aria-hidden="true" />
            {copy.liveLabel}
          </span>
          <span className="truncate text-[13px] font-semibold text-fg">{copy.title}</span>
        </div>
        <div data-testid="group-video-chat-banner-count" className="truncate text-xs text-fg-muted">
          {copy.subtitle}
        </div>
      </div>
      {faces.length > 0 && (
        <div className="hidden shrink-0 items-center -space-x-2 sm:flex" aria-hidden="true">
          {faces.map((p) => (
            <UserAvatar
              key={p.userId}
              displayName={p.displayName}
              avatarUrl={p.avatarUrl}
              size="xs"
              className="ring-2 ring-surface"
            />
          ))}
          {extra > 0 && (
            <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-tint-strong px-1 text-[11px] font-semibold text-fg-secondary ring-2 ring-surface">
              +{extra}
            </span>
          )}
        </div>
      )}
      {inVideoChat ? (
        <span
          data-testid="group-video-chat-on-air"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400"
        >
          <span className="lsm-live-dot" aria-hidden="true" />
          Вы в эфире
        </span>
      ) : (
        <button
          type="button"
          data-testid="group-video-chat-join-btn"
          onClick={onJoin}
          className="shrink-0 rounded-full bg-live-fill px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-600 active:scale-95"
        >
          Присоединиться
        </button>
      )}
      {canEnd &&
        (confirmEnd ? (
          <span className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              data-testid="group-video-chat-end-confirm-btn"
              onClick={() => {
                setConfirmEnd(false);
                onEnd();
              }}
              className="rounded-full bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
            >
              Завершить для всех
            </button>
            <button
              type="button"
              onClick={() => setConfirmEnd(false)}
              className="rounded-full px-2 py-1.5 text-xs text-fg-muted hover:bg-tint-strong"
            >
              Отмена
            </button>
          </span>
        ) : (
          <button
            type="button"
            data-testid="group-video-chat-end-btn"
            onClick={() => setConfirmEnd(true)}
            title="Завершить видеочат"
            aria-label="Завершить видеочат"
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-medium text-danger transition hover:bg-danger/10"
          >
            <PhoneOff className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Завершить</span>
          </button>
        ))}
    </div>
  );
}
