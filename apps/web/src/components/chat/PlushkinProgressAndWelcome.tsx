import {
  type ConversationAiProgressEventDTO,
  PLUSHKIN_DM_STARTERS,
  type PlushkinResponseMode,
} from "@lsm/shared/client";
import {
  AlertTriangle,
  ArrowUpRight,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Globe,
  Loader2,
  Sparkles,
  Square,
  Zap,
} from "lucide-react";
import { memo, useEffect, useState } from "react";
import { MarkdownMessage } from "./MarkdownMessage";

export const MODE_BADGE_META: Record<
  PlushkinResponseMode,
  { label: string; icon: typeof Zap; cls: string }
> = {
  fast: {
    label: "Быстрый",
    icon: Zap,
    cls: "border-sky-500/30 bg-sky-500/12 text-sky-700 dark:text-sky-300",
  },
  thinking: {
    label: "Думал",
    icon: Brain,
    cls: "border-violet-500/30 bg-violet-500/12 text-violet-700 dark:text-violet-300",
  },
  deep_search: {
    label: "DeepSearch",
    icon: Globe,
    cls: "border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  },
};

export const PlushkinAiProgressBubble = memo(function PlushkinAiProgressBubble({
  progress,
  onStop,
}: {
  progress: ConversationAiProgressEventDTO;
  onStop?: () => void;
}) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [thinkingOpen, setThinkingOpen] = useState(true);
  useEffect(() => {
    const startMs = Date.parse(progress.startedAt) || Date.now();
    const tick = () => setElapsedSec(Math.max(0, (Date.now() - startMs) / 1000));
    tick();
    const timer = window.setInterval(tick, 200);
    return () => window.clearInterval(timer);
  }, [progress.startedAt]);

  const meta = MODE_BADGE_META[progress.mode] ?? MODE_BADGE_META.fast;
  const ModeIcon = meta.icon;

  return (
    <div
      data-testid="plushkin-ai-progress-bubble"
      className="animate-lsm-msg-in mt-3 flex items-start gap-2.5 px-1"
    >
      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-600/90 to-indigo-600/90 text-white shadow-xs">
        <Sparkles className="h-3.5 w-3.5" />
      </div>
      <div className="lsm-bubble-ai max-w-[min(90%,720px)] flex-1 rounded-2xl rounded-tl-xs border border-accent/25 px-3.5 py-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
            <span className="text-xs font-semibold text-fg">{progress.label}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${meta.cls}`}
            >
              <ModeIcon className="h-2.5 w-2.5" />
              <span>{meta.label}</span>
            </span>
            <span className="font-mono text-[10px] text-fg-muted tabular-nums">
              {elapsedSec.toFixed(1)}с
            </span>
            {onStop && (
              <button
                type="button"
                data-testid="plushkin-stop-btn"
                onClick={onStop}
                title="Остановить генерацию"
                className="inline-flex h-6 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/12 px-2 text-[10.5px] font-semibold text-rose-600 transition-colors hover:bg-rose-500/20 dark:text-rose-300"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                <span>Стоп</span>
              </button>
            )}
          </div>
        </div>

        {progress.thinking?.trim() && (
          <div className="mt-2 rounded-xl border border-line bg-surface-subtle/80 px-2.5 py-2">
            <button
              type="button"
              onClick={() => setThinkingOpen((p) => !p)}
              className="flex w-full items-center justify-between gap-2 text-[10.5px] font-semibold text-violet-700 dark:text-violet-300"
            >
              <span className="inline-flex items-center gap-1.5">
                <Brain className="h-3 w-3 animate-pulse" />
                <span>Рассуждения в реальном времени</span>
              </span>
              {thinkingOpen ? (
                <ChevronUp className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
            {thinkingOpen && (
              <p className="mt-1.5 whitespace-pre-wrap text-[11.5px] leading-relaxed text-fg-secondary">
                {progress.thinking}
              </p>
            )}
          </div>
        )}

        {progress.steps && progress.steps.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {progress.steps.map((st) => (
              <span
                key={`${st.provider}-${st.toolName}-${st.label}-${st.summary ?? ""}`}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-subtle px-2 py-0.5 text-[10px] text-fg-secondary"
              >
                {st.status === "running" ? (
                  <Loader2 className="h-2.5 w-2.5 animate-spin text-accent" />
                ) : st.status === "ok" ? (
                  <CheckCircle2 className="h-2.5 w-2.5 text-emerald-500" />
                ) : (
                  <AlertTriangle className="h-2.5 w-2.5 text-rose-500" />
                )}
                <span className="uppercase font-semibold opacity-75">{st.provider}</span>
                <span>{st.label}</span>
              </span>
            ))}
          </div>
        )}

        {progress.partialContent && (
          <div className="mt-2.5 border-t border-line pt-2 text-sm text-fg">
            <MarkdownMessage content={progress.partialContent} />
            <span
              aria-hidden="true"
              className="ml-1 inline-block h-3.5 w-1.5 animate-pulse rounded-xs bg-accent align-middle"
            />
          </div>
        )}
      </div>
    </div>
  );
});

export const PlushkinWelcomeHero = memo(function PlushkinWelcomeHero({
  mode,
  onSelectStarter,
}: {
  mode: PlushkinResponseMode;
  onSelectStarter: (prompt: string, mode: PlushkinResponseMode) => void;
}) {
  return (
    <div
      data-testid="plushkin-welcome-hero"
      className="mx-auto my-auto flex w-full max-w-2xl flex-col items-center px-4 py-8 text-center"
    >
      <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-accent/30 bg-accent-soft text-accent shadow-sm">
        <Sparkles className="h-7 w-7" />
      </div>
      <h2 className="text-lg font-semibold tracking-tight text-fg">Плюшкин — ваш ИИ-ассистент</h2>
      <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-fg-muted">
        Пишите напрямую без <code className="rounded bg-tint px-1 py-0.5 font-mono">@Плюшкин</code>{" "}
        или прикрепляйте файлы и код. Переключайте режимы <strong>Быстрый</strong>,{" "}
        <strong>Думать</strong> и <strong>DeepSearch</strong> или вводите команды через{" "}
        <code className="rounded bg-tint px-1 py-0.5 font-mono">/</code>.
      </p>
      <div className="mt-5 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2">
        {PLUSHKIN_DM_STARTERS.map((card) => (
          <button
            key={card.id}
            type="button"
            data-testid={`plushkin-starter-${card.id}`}
            onClick={() => onSelectStarter(card.prompt, card.mode || mode)}
            className="group flex flex-col items-start rounded-2xl border border-line bg-surface p-3.5 text-left transition-all hover:border-accent/45 hover:bg-surface-elevated"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="rounded-full border border-accent/25 bg-accent-soft px-2 py-0.5 text-[10px] font-semibold text-accent">
                {card.tag}
              </span>
              <ArrowUpRight className="h-3.5 w-3.5 text-fg-muted transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent" />
            </div>
            <div className="mt-2 text-xs font-semibold text-fg">{card.title}</div>
            <div className="mt-0.5 text-[11px] leading-snug text-fg-muted">{card.subtitle}</div>
          </button>
        ))}
      </div>
    </div>
  );
});
