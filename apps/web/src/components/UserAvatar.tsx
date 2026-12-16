import type { PresenceStatus } from "@lsm/shared/client";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import { getAvatarGradient, getInitials } from "../lib/uiHelpers";
import { EmojiGlyph } from "./EmojiRenderer";

type UserAvatarSize = "xs" | "sm" | "md" | "lg" | "xl" | "2xl";

const SIZE_CLASSES: Record<
  UserAvatarSize,
  { box: string; text: string; dot: string; icon: string }
> = {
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
  ringClassName = "ring-surface",
  className = "",
  testId,
}: UserAvatarProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (failedUrl !== null && failedUrl !== (avatarUrl ?? null)) {
    setFailedUrl(null);
  }
  const imgFailed = Boolean(avatarUrl && failedUrl === avatarUrl);
  const dims = SIZE_CLASSES[size];

  return (
    <span
      data-testid={testId}
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full ${dims.box} ${className}`}
    >
      {avatarUrl && !imgFailed && !isAi ? (
        <img
          src={avatarUrl}
          alt={displayName}
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(avatarUrl ?? null)}
          className="h-full w-full rounded-full object-cover ring-1 ring-white/10"
        />
      ) : (
        <span
          className={`flex h-full w-full items-center justify-center rounded-full bg-gradient-to-br font-semibold text-white select-none ${dims.text} ${isAi ? "from-blue-600/90 to-indigo-600/90" : getAvatarGradient(displayName)}`}
        >
          {isAi ? <Sparkles className={dims.icon} /> : getInitials(displayName)}
        </span>
      )}
      {presenceStatus && presenceStatus !== "offline" && (
        <span
          title={presenceStatus === "in_call" ? "В звонке" : "В сети"}
          className={`absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ${dims.dot} ${ringClassName} ${presenceStatus === "in_call" ? "bg-amber-400" : "bg-emerald-500"}`}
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
  return emoji ? (
    <span
      data-testid={testId}
      title={statusText ? `${emoji} ${statusText}` : emoji}
      className={`inline-flex shrink-0 items-center leading-none select-none ${className}`}
    >
      <EmojiGlyph emoji={emoji} size={16} animated={false} />
    </span>
  ) : null;
}
