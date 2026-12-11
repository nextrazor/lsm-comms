import type { CSSProperties, ReactNode } from "react";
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
import { QUICK_CALL_REACTIONS } from "@lsm/shared";

export const CALL_REACTION_EMOJIS = QUICK_CALL_REACTIONS;
export const CLOWN_EMOJI = "🤡" as const;
export const CLOWN_WINDOW_MS = 20_000;
export const CLOWN_MASK_DURATION_MS = 20_000;

export interface FloatingReactionItem {
  id: string;
  emoji: string;
  senderName: string;
  leftPercent: number;
  swayPx: number;
  createdAt: number;
}

export type CallToastTone = "info" | "success" | "warning" | "clown";

export type CallToastIcon =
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
  onClick?: () => void;
}

export function evaluateClownEasterEgg(params: {
  participantIdentities: string[];
  clownVotes: Map<string, number>;
  now: number;
  windowMs?: number;
}): { triggered: true; targetIdentity: string } | { triggered: false } {
  const { participantIdentities, clownVotes, now, windowMs } = params;
  const cutoff = now - (windowMs ?? CLOWN_WINDOW_MS);

  const participantSet = new Set<string>();
  for (const identity of participantIdentities) {
    if (identity.trim().length > 0) {
      participantSet.add(identity);
    }
  }
  const uniqueParticipants = Array.from(participantSet);

  if (uniqueParticipants.length < 5) {
    return { triggered: false };
  }

  const activeVoterSet = new Set<string>();
  for (const [voterId, timestamp] of clownVotes.entries()) {
    if (!participantSet.has(voterId) || timestamp < cutoff) {
      clownVotes.delete(voterId);
    } else {
      activeVoterSet.add(voterId);
    }
  }

  if (activeVoterSet.size < 4) {
    return { triggered: false };
  }

  const nonVoters = uniqueParticipants
    .filter((id) => !activeVoterSet.has(id))
    .sort();

  if (nonVoters.length >= 1) {
    return { triggered: true, targetIdentity: nonVoters[0]! };
  }

  return { triggered: false };
}

export interface CallReactionsLayerProps {
  reactions: FloatingReactionItem[];
}

export function CallReactionsLayer({ reactions }: CallReactionsLayerProps) {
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
          <span
            aria-hidden="true"
            className="text-4xl drop-shadow-[0_6px_14px_rgba(0,0,0,0.65)]"
          >
            {item.emoji}
          </span>
          <span className="rounded-full bg-zinc-950/75 border border-white/10 px-2 py-0.5 text-[11px] font-medium text-zinc-100 backdrop-blur-xs whitespace-nowrap">
            {item.senderName}
          </span>
        </div>
      ))}
    </div>
  );
}

function renderToastIcon(icon: CallToastIcon | undefined, tone: CallToastTone): ReactNode {
  if (icon === "clown" || tone === "clown") {
    return (
      <span aria-hidden="true" className="text-base leading-none shrink-0">
        {CLOWN_EMOJI}
      </span>
    );
  }

  const iconClass = "h-4 w-4 shrink-0";
  switch (icon) {
    case "join":
      return <UserPlus className={`${iconClass} text-emerald-400`} />;
    case "leave":
      return <UserMinus className={`${iconClass} text-zinc-400`} />;
    case "hand":
      return <Hand className={`${iconClass} text-amber-400`} />;
    case "screen":
      return <MonitorUp className={`${iconClass} text-sky-400`} />;
    case "copy":
      return <CopyCheck className={`${iconClass} text-emerald-400`} />;
    case "record":
      return <Disc className={`${iconClass} text-rose-400`} />;
    case "ai":
      return <Bot className={`${iconClass} text-violet-400`} />;
    case "lobby":
      return <ShieldAlert className={`${iconClass} text-amber-400`} />;
    case "mute":
      return <MicOff className={`${iconClass} text-rose-400`} />;
    case "chat":
      return <MessageCircle className={`${iconClass} text-sky-400`} />;
    default:
      return <Info className={`${iconClass} text-sky-400`} />;
  }
}

function getToastToneClasses(tone: CallToastTone): string {
  switch (tone) {
    case "success":
      return "border-emerald-400/45 bg-[#12151C]/95 text-emerald-50 shadow-2xl shadow-black/70";
    case "warning":
      return "border-amber-400/50 bg-[#12151C]/95 text-amber-50 shadow-2xl shadow-black/70";
    case "clown":
      return "border-rose-400/70 bg-gradient-to-r from-rose-950/95 via-amber-950/95 to-fuchsia-950/95 text-amber-100 shadow-[0_0_24px_rgba(244,63,94,0.35)]";
    case "info":
    default:
      return "border-white/20 bg-[#12151C]/95 text-zinc-100 shadow-2xl shadow-black/70";
  }
}

export interface CallToastStackProps {
  toasts: CallToastItem[];
  onDismiss?: (id: string) => void;
}

export function CallToastStack({ toasts, onDismiss }: CallToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      data-testid="call-toast-stack"
      role="region"
      aria-live="polite"
      aria-label="Уведомления звонка"
      className="lsm-cinema-dark pointer-events-none absolute bottom-4 right-4 z-[45] flex w-80 max-w-[calc(100%-2rem)] flex-col gap-2"
    >
      {toasts.map((toast) => {
        const tone: CallToastTone = toast.tone ?? "info";
        return (
          <div
            key={toast.id}
            data-testid="call-toast"
            data-tone={tone}
            role={tone === "warning" ? "alert" : "status"}
            className={`animate-lsm-toast-in pointer-events-auto flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium backdrop-blur-md transition ${getToastToneClasses(tone)} ${
              toast.onClick ? "hover:border-sky-400/65" : ""
            }`}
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
                <span className="mt-0.5 shrink-0">{renderToastIcon(toast.icon, tone)}</span>
                <span className="min-w-0 flex-1 leading-snug break-words">{toast.message}</span>
              </button>
            ) : (
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <span className="mt-0.5 shrink-0">{renderToastIcon(toast.icon, tone)}</span>
                <span className="min-w-0 flex-1 leading-snug break-words">{toast.message}</span>
              </div>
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
    </div>
  );
}
