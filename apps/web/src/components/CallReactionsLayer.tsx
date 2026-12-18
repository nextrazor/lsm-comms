import { QUICK_CALL_REACTIONS } from "@lsm/shared/client";
import {
  Bot,
  CopyCheck,
  Disc,
  Hand,
  Info,
  MessageCircle,
  MicOff,
  MonitorUp,
  ShieldAlert,
  UserMinus,
  UserPlus,
  X,
} from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { EmojiGlyph } from "./EmojiRenderer";

export const CALL_REACTION_EMOJIS = QUICK_CALL_REACTIONS;
export const CLOWN_EMOJI = "🤡" as const;
const CLOWN_WINDOW_MS = 20_000;
export const CLOWN_MASK_DURATION_MS = 20_000;

export interface FloatingReactionItem {
  id: string;
  emoji: string;
  senderName: string;
  leftPercent: number;
  swayPx: number;
  createdAt: number;
}
type CallToastTone = "info" | "success" | "warning" | "clown";
type CallToastIcon =
  | "join"
  | "leave"
  | "hand"
  | "screen"
  | "copy"
  | "record"
  | "ai"
  | "lobby"
  | "clown"
  | "mute"
  | "chat";
export interface CallToastItem {
  id: string;
  message: string;
  tone?: CallToastTone;
  icon?: CallToastIcon;
  action?: { label: string; onClick: () => void };
  onClick?: () => void;
}

export function evaluateClownEasterEgg({
  participantIdentities,
  clownVotes,
  now,
  windowMs,
}: {
  participantIdentities: string[];
  clownVotes: Map<string, number>;
  now: number;
  windowMs?: number;
}): { triggered: true; targetIdentity: string } | { triggered: false } {
  const cutoff = now - (windowMs ?? CLOWN_WINDOW_MS);
  const participantSet = new Set(participantIdentities.filter((id) => id.trim().length > 0));
  if (participantSet.size < 5) return { triggered: false };
  const activeVoterSet = new Set<string>();
  for (const [voterId, ts] of clownVotes.entries()) {
    if (!participantSet.has(voterId) || ts < cutoff) clownVotes.delete(voterId);
    else activeVoterSet.add(voterId);
  }
  if (activeVoterSet.size < 4) return { triggered: false };
  const nonVoter = Array.from(participantSet)
    .filter((id) => !activeVoterSet.has(id))
    .sort()[0];
  return nonVoter ? { triggered: true, targetIdentity: nonVoter } : { triggered: false };
}

export function CallReactionsLayer({ reactions }: { reactions: FloatingReactionItem[] }) {
  return (
    <div
      data-testid="floating-reactions-layer"
      className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
    >
      {reactions.map((item) => (
        <div
          key={item.id}
          data-testid="floating-reaction"
          style={
            {
              left: `${item.leftPercent}%`,
              bottom: "88px",
              "--sway-x": `${item.swayPx}px`,
            } as CSSProperties
          }
          className="animate-lsm-float-up absolute flex -translate-x-1/2 flex-col items-center gap-1 select-none"
        >
          <span aria-hidden="true" className="drop-shadow-[0_6px_14px_rgba(0,0,0,0.65)]">
            <EmojiGlyph emoji={item.emoji} size={48} animated />
          </span>
          <span className="rounded-full bg-zinc-950/75 border border-white/10 px-2 py-0.5 text-[11px] font-medium text-zinc-100 backdrop-blur-xs whitespace-nowrap">
            {item.senderName}
          </span>
        </div>
      ))}
    </div>
  );
}

const TOAST_ICONS: Record<Exclude<CallToastIcon, "clown">, ReactNode> = {
  join: <UserPlus className="h-4 w-4 shrink-0 text-emerald-400" />,
  leave: <UserMinus className="h-4 w-4 shrink-0 text-zinc-400" />,
  hand: <Hand className="h-4 w-4 shrink-0 text-amber-400" />,
  screen: <MonitorUp className="h-4 w-4 shrink-0 text-sky-400" />,
  copy: <CopyCheck className="h-4 w-4 shrink-0 text-emerald-400" />,
  record: <Disc className="h-4 w-4 shrink-0 text-rose-400" />,
  ai: <Bot className="h-4 w-4 shrink-0 text-violet-400" />,
  lobby: <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400" />,
  mute: <MicOff className="h-4 w-4 shrink-0 text-rose-400" />,
  chat: <MessageCircle className="h-4 w-4 shrink-0 text-sky-400" />,
};
const TONE_CLS: Record<CallToastTone, string> = {
  success: "border-emerald-400/45 bg-surface-subtle/95 text-emerald-50 shadow-2xl shadow-black/70",
  warning: "border-amber-400/50 bg-surface-subtle/95 text-amber-50 shadow-2xl shadow-black/70",
  clown:
    "border-rose-400/70 bg-gradient-to-r from-rose-950/95 via-amber-950/95 to-fuchsia-950/95 text-amber-100 shadow-[0_0_24px_rgba(244,63,94,0.35)]",
  info: "border-white/20 bg-surface-subtle/95 text-zinc-100 shadow-2xl shadow-black/70",
};

export function CallToastStack({
  toasts,
  onDismiss,
}: {
  toasts: CallToastItem[];
  onDismiss?: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <section
      data-testid="call-toast-stack"
      aria-live="polite"
      aria-label="Уведомления звонка"
      className="lsm-cinema-dark pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-[45] flex w-auto max-w-[min(360px,calc(100%-2rem))] flex-col items-center gap-1.5"
    >
      {toasts.map((toast) => {
        const tone: CallToastTone = toast.tone ?? "info";
        const iconEl =
          toast.icon === "clown" || tone === "clown" ? (
            <span aria-hidden="true" className="text-base leading-none shrink-0">
              {CLOWN_EMOJI}
            </span>
          ) : toast.icon ? (
            TOAST_ICONS[toast.icon]
          ) : (
            <Info className="h-4 w-4 shrink-0 text-sky-400" />
          );
        const content = (
          <>
            <span className="mt-0.5 shrink-0">{iconEl}</span>
            <span className="min-w-0 flex-1 leading-snug break-words">{toast.message}</span>
          </>
        );
        return (
          <div
            key={toast.id}
            data-testid="call-toast"
            data-tone={tone}
            role={tone === "warning" ? "alert" : "status"}
            className={`animate-lsm-toast-in pointer-events-auto flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium backdrop-blur-md transition ${TONE_CLS[tone]} ${toast.onClick ? "hover:border-sky-400/65" : ""}`}
          >
            {toast.onClick ? (
              <button
                type="button"
                onClick={() => {
                  toast.onClick?.();
                  onDismiss?.(toast.id);
                }}
                className="flex min-w-0 flex-1 items-start gap-2.5 text-left cursor-pointer"
              >
                {content}
              </button>
            ) : (
              <div className="flex min-w-0 flex-1 items-start gap-2.5">{content}</div>
            )}
            {toast.action && (
              <button
                type="button"
                data-testid="call-toast-action"
                onClick={(e) => {
                  e.stopPropagation();
                  toast.action?.onClick();
                  onDismiss?.(toast.id);
                }}
                className="shrink-0 rounded-lg border border-sky-400/40 bg-sky-500/20 px-2 py-0.5 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/35 cursor-pointer"
              >
                {toast.action.label}
              </button>
            )}
            {onDismiss && (
              <button
                type="button"
                data-testid="call-toast-dismiss"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismiss(toast.id);
                }}
                aria-label="Скрыть уведомление"
                title="Скрыть"
                className="shrink-0 rounded-full p-0.5 text-zinc-400 transition hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}
