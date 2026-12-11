import { useEffect, useState } from "react";
import { Bot } from "lucide-react";
import type { PresenceStatus } from "@lsm/shared";
import { getAvatarGradient, getInitials } from "../lib/uiHelpers";

export type UserAvatarSize = "xs" | "sm" | "md" | "lg" | "xl" | "2xl";

const SIZE_CLASSES: Record<UserAvatarSize, { box: string; text: string; dot: string; icon: string }> = {
  xs: { box: "h-6 w-6", text: "text-[10px]", dot: "h-2 w-2", icon: "h-3.5 w-3.5" },
  sm: { box: "h-7 w-7", text: "text-[11px]", dot: "h-2 w-2", icon: "h-3.5 w-3.5" },
  md: { box: "h-8 w-8", text: "text-[11px]", dot: "h-2.5 w-2.5", icon: "h-4 w-4" },
  lg: { box: "h-10 w-10", text: "text-xs", dot: "h-2.5 w-2.5", icon: "h-5 w-5" },
  xl: { box: "h-16 w-16", text: "text-xl", dot: "h-3.5 w-3.5", icon: "h-7 w-7" },
  "2xl": { box: "h-20 w-20", text: "text-2xl", dot: "h-4 w-4", icon: "h-8 w-8" },
};

export interface UserAvatarProps {
  displayName: string;
  avatarUrl?: string | null;
  size?: UserAvatarSize;
  isAi?: boolean;
  presenceStatus?: PresenceStatus | null;
  ringClassName?: string;
  className?: string;
  testId?: string;
}

export function UserAvatar({
  displayName,
  avatarUrl,
  size = "md",
  isAi = false,
  presenceStatus = null,
  ringClassName = "ring-[var(--lsm-surface)]",
  className = "",
  testId,
}: UserAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [avatarUrl]);

  const dims = SIZE_CLASSES[size];
  const hasImage = Boolean(avatarUrl && !imgFailed && !isAi);

  return (
    <span
      data-testid={testId}
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full ${dims.box} ${className}`}
    >
      {hasImage ? (
        <img
          src={avatarUrl!}
          alt={displayName}
          onError={() => setImgFailed(true)}
          className={`h-full w-full rounded-full object-cover ring-1 ring-white/10`}
        />
      ) : (
        <span
          className={`flex h-full w-full items-center justify-center rounded-full bg-gradient-to-br font-semibold text-white select-none ${dims.text} ${
            isAi ? "from-[#334155] to-[#1e293b]" : getAvatarGradient(displayName)
          }`}
        >
          {isAi ? <Bot className={dims.icon} /> : getInitials(displayName)}
        </span>
      )}

      {presenceStatus && presenceStatus !== "offline" && (
        <span
          title={presenceStatus === "in_call" ? "В звонке" : "В сети"}
          className={`absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ${dims.dot} ${ringClassName} ${
            presenceStatus === "in_call" ? "bg-amber-400" : "bg-emerald-500"
          }`}
        />
      )}
    </span>
  );
}

export function StatusEmojiBadge({
  emoji,
  statusText,
  className = "",
  testId = "user-status-emoji",
}: {
  emoji?: string | null;
  statusText?: string | null;
  className?: string;
  testId?: string;
}) {
  if (!emoji) return null;
  return (
    <span
      data-testid={testId}
      title={statusText ? `${emoji} ${statusText}` : emoji}
      className={`inline-flex shrink-0 items-center leading-none select-none ${className}`}
    >
      {emoji}
    </span>
  );
}
