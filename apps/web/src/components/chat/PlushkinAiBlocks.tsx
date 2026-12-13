import {
  type AiMessageFeedback,
  type AiMessageMetaDTO,
  type PlushkinRefinementKind,
  type PlushkinResponseMode,
  pluralRu,
} from "@lsm/shared/client";
import {
  AlertTriangle,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  CornerDownRight,
  ExternalLink,
  Globe,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
  Wrench,
} from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { isSafeHttpUrl } from "../../lib/uiHelpers";
import { useDismissible } from "../ui/Primitives";
import { MODE_BADGE_META } from "./PlushkinProgressAndWelcome";

export { PlushkinAiProgressBubble, PlushkinWelcomeHero } from "./PlushkinProgressAndWelcome";

const REFINEMENT_ITEMS: ReadonlyArray<{ id: PlushkinRefinementKind; label: string }> = [
  { id: "shorter", label: "Короче" },
  { id: "longer", label: "Подробнее" },
  { id: "table", label: "В таблицу" },
  { id: "tasks", label: "В задачи" },
];

function formatLatency(ms?: number): string {
  if (!ms || ms <= 0) return "";
  return ms < 1000 ? `${ms} мс` : `${(ms / 1000).toFixed(1)}с`;
}

export const PlushkinAiHeaderMeta = memo(function PlushkinAiHeaderMeta({
  aiMeta,
}: {
  aiMeta?: AiMessageMetaDTO | null;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!aiMeta) return null;
  const meta = MODE_BADGE_META[aiMeta.mode] ?? MODE_BADGE_META.fast;
  const ModeIcon = meta.icon;
  const steps = aiMeta.steps ?? [];
  const hasTrace = Boolean(aiMeta.thinking?.trim() || steps.length > 0);
  const latency = formatLatency(aiMeta.latencyMs);

  return (
    <div className="mb-2 space-y-1.5" data-testid="plushkin-ai-header-meta">
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${meta.cls}`}
        >
          <ModeIcon className="h-3 w-3" />
          <span>{meta.label}</span>
          {latency && <span className="opacity-75">· {latency}</span>}
        </span>

        {aiMeta.command && (
          <span className="rounded-full border border-line bg-tint px-2 py-0.5 font-mono text-[10px] text-fg-secondary">
            {aiMeta.command}
          </span>
        )}

        {aiMeta.modelUsed &&
          aiMeta.modelUsed !== "local_heuristic" &&
          aiMeta.modelUsed !== "heuristic" && (
            <span
              data-testid="plushkin-model-badge"
              title={
                aiMeta.providerUsed
                  ? `Модель: ${aiMeta.modelUsed} (${aiMeta.providerUsed})`
                  : `Модель: ${aiMeta.modelUsed}`
              }
              className="hidden sm:inline-flex items-center rounded-full border border-line bg-tint px-2 py-0.5 font-mono text-[9.5px] text-fg-dim"
            >
              {aiMeta.modelUsed.replace(/^models\//, "").slice(0, 28)}
            </span>
          )}

        {hasTrace && (
          <button
            type="button"
            data-testid="plushkin-thinking-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((p) => !p)}
            className="inline-flex items-center gap-1 rounded-full border border-line bg-tint px-2 py-0.5 text-[10.5px] font-medium text-fg-secondary transition-colors hover:bg-tint-strong hover:text-fg"
          >
            <Wrench className="h-2.5 w-2.5 opacity-80" />
            <span>
              {steps.length > 0
                ? `Ход мыслей · ${steps.length} ${pluralRu(steps.length, "шаг", "шага", "шагов")}`
                : "Ход рассуждений"}
            </span>
            {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        )}
      </div>

      {hasTrace && expanded && (
        <div
          data-testid="plushkin-thinking-panel"
          className="animate-lsm-pop space-y-2 rounded-xl border border-line bg-surface-subtle/90 px-3 py-2.5 text-xs text-fg-secondary"
        >
          {aiMeta.thinking?.trim() && (
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                <Brain className="h-3 w-3 text-violet-600 dark:text-violet-400" />
                <span>Рассуждения</span>
              </div>
              <p className="whitespace-pre-wrap text-[11.5px] leading-relaxed text-fg-secondary">
                {aiMeta.thinking}
              </p>
            </div>
          )}

          {steps.length > 0 && (
            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                Выполненные действия ({steps.length})
              </div>
              <div className="space-y-1">
                {steps.map((step) => (
                  <div
                    key={`${step.provider}-${step.toolName}-${step.label}-${step.summary ?? ""}`}
                    className="flex items-start justify-between gap-2 rounded-lg border border-line bg-surface px-2 py-1.5 text-[11px]"
                  >
                    <div className="flex min-w-0 items-start gap-1.5">
                      {step.status === "ok" ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                      ) : step.status === "error" ? (
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-500" />
                      ) : (
                        <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                      )}
                      <div className="min-w-0">
                        <div className="font-medium text-fg">
                          <span className="mr-1.5 rounded bg-tint px-1 py-0.25 text-[9.5px] uppercase text-fg-muted">
                            {step.provider}
                          </span>
                          {step.label}
                        </div>
                        {step.summary && (
                          <div className="mt-0.5 truncate text-[10.5px] text-fg-muted">
                            {step.summary}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5 text-[10px] text-fg-dim">
                      {step.durationMs ? <span>{formatLatency(step.durationMs)}</span> : null}
                      {step.url && isSafeHttpUrl(step.url) && (
                        <a
                          href={step.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-accent hover:underline"
                          aria-label="Открыть ссылку"
                        >
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

export const PlushkinAiFooterActions = memo(function PlushkinAiFooterActions({
  content,
  aiMeta,
  authToken,
  canInteract,
  isLatestAi,
  compact,
  onSendFollowUp,
  onRegenerate,
  onFeedback,
  onSwitchVersion,
}: {
  content: string;
  aiMeta?: AiMessageMetaDTO | null;
  authToken?: string;
  canInteract: boolean;
  isLatestAi: boolean;
  compact?: boolean;
  onSendFollowUp?: (prompt: string) => void;
  onRegenerate?: (opts?: {
    mode?: PlushkinResponseMode;
    refinement?: PlushkinRefinementKind;
  }) => void;
  onFeedback?: (feedback: AiMessageFeedback | null) => void;
  onSwitchVersion?: (versionIndex: number) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [refineOpen, setRefineOpen] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const refineRef = useRef<HTMLDivElement>(null);
  useDismissible(refineOpen, () => setRefineOpen(false), [refineRef]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (speaking && typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [speaking]);

  const sources = (aiMeta?.sources ?? []).filter((s) => isSafeHttpUrl(s.url));
  const followUps = isLatestAi ? (aiMeta?.followUps ?? []) : [];
  const currentFeedback = aiMeta?.feedback ?? null;
  const versions = aiMeta?.versions ?? [];
  const activeVersionIndex = aiMeta?.activeVersionIndex ?? Math.max(0, versions.length - 1);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore clipboard error */
    }
  };

  const handleToggleSpeak = async () => {
    if (typeof window === "undefined") return;
    if (speaking) {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const cleanText = content
      .replace(/```[\s\S]*?```/g, " [фрагмент кода] ")
      .replace(/[#*_`>|~-]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 1500);
    if (!cleanText) return;
    setSpeaking(true);
    if (authToken) {
      try {
        const tts = await api.synthesizePlushkinTts(authToken, cleanText);
        const audio = new Audio(`data:${tts.mimeType};base64,${tts.audioBase64}`);
        audioRef.current = audio;
        audio.onended = () => {
          audioRef.current = null;
          setSpeaking(false);
        };
        audio.onerror = () => {
          audioRef.current = null;
          setSpeaking(false);
        };
        await audio.play();
        return;
      } catch {
        /* fallback to browser speechSynthesis */
      }
    }
    if (!("speechSynthesis" in window)) {
      setSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(cleanText);
    utter.lang = "ru-RU";
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utter);
  };

  return (
    <div className="mt-2.5 space-y-2 border-t border-line pt-2" data-testid="plushkin-ai-footer">
      {sources.length > 0 && (
        <div className="space-y-1" data-testid="plushkin-ai-sources">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
            Источники ({sources.length})
          </div>
          <div className="flex flex-wrap gap-1.5">
            {sources.map((src) => (
              <a
                key={`${src.index}-${src.url}`}
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                title={src.snippet || src.title}
                className="inline-flex max-w-[230px] items-center gap-1.5 rounded-lg border border-line bg-surface-subtle px-2 py-1 text-[11px] text-fg-secondary transition-colors hover:border-accent/45 hover:bg-accent-soft hover:text-fg"
              >
                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-accent-soft font-mono text-[9.5px] font-semibold text-accent">
                  {src.index}
                </span>
                <Globe className="h-3 w-3 shrink-0 opacity-65" />
                <span className="truncate font-medium">{src.domain}</span>
              </a>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1">
          {versions.length > 1 && onSwitchVersion && (
            <div
              data-testid="plushkin-version-pager"
              className="mr-0.5 inline-flex h-7 items-center rounded-lg border border-line bg-tint px-0.5 text-[11px] font-medium text-fg-secondary"
            >
              <button
                type="button"
                aria-label="Предыдущая версия ответа"
                disabled={activeVersionIndex <= 0}
                onClick={() => onSwitchVersion(activeVersionIndex - 1)}
                className="inline-flex h-6 w-5 items-center justify-center rounded text-fg-secondary hover:bg-tint-strong hover:text-fg disabled:opacity-35"
              >
                <ChevronLeft className="h-3 w-3" />
              </button>
              <span className="px-1 font-mono text-[10.5px] tabular-nums">
                {activeVersionIndex + 1}/{versions.length}
              </span>
              <button
                type="button"
                aria-label="Следующая версия ответа"
                disabled={activeVersionIndex >= versions.length - 1}
                onClick={() => onSwitchVersion(activeVersionIndex + 1)}
                className="inline-flex h-6 w-5 items-center justify-center rounded text-fg-secondary hover:bg-tint-strong hover:text-fg disabled:opacity-35"
              >
                <ChevronRight className="h-3 w-3" />
              </button>
            </div>
          )}

          <button
            type="button"
            data-testid="plushkin-copy-answer-btn"
            onClick={() => void handleCopy()}
            title={copied ? "Скопировано" : "Копировать ответ"}
            aria-label={copied ? "Скопировано" : "Копировать ответ"}
            className={`inline-flex h-7 items-center justify-center gap-1 rounded-lg border border-line bg-tint text-[11px] font-medium text-fg-secondary transition-colors hover:bg-tint-strong hover:text-fg ${
              compact ? "w-7" : "px-2"
            }`}
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-emerald-500" />
                {!compact && <span>Скопировано</span>}
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                {!compact && <span>Копировать</span>}
              </>
            )}
          </button>

          {canInteract && onRegenerate && (
            <button
              type="button"
              data-testid="plushkin-regenerate-btn"
              onClick={() => onRegenerate()}
              title="Повторить ответ (создаст новую версию)"
              aria-label="Повторить ответ"
              className={`inline-flex h-7 items-center justify-center gap-1 rounded-lg border border-line bg-tint text-[11px] font-medium text-fg-secondary transition-colors hover:bg-tint-strong hover:text-fg ${
                compact ? "w-7" : "px-2"
              }`}
            >
              <RefreshCw className="h-3 w-3" />
              {!compact && <span>Повторить</span>}
            </button>
          )}

          {canInteract && onRegenerate && (
            <div className="relative" ref={refineRef}>
              <button
                type="button"
                data-testid="plushkin-refine-toggle-btn"
                aria-expanded={refineOpen}
                title="Уточнить формат ответа"
                aria-label="Уточнить формат ответа"
                onClick={() => setRefineOpen((p) => !p)}
                className={`inline-flex h-7 items-center justify-center gap-1 rounded-lg border text-[11px] font-medium transition-colors ${
                  compact ? "w-7" : "px-2"
                } ${
                  refineOpen
                    ? "border-accent/45 bg-accent-soft text-accent"
                    : "border-line bg-tint text-fg-secondary hover:bg-tint-strong hover:text-fg"
                }`}
              >
                <SlidersHorizontal className="h-3 w-3" />
                {!compact && <span>Уточнить</span>}
              </button>
              {refineOpen && (
                <div
                  data-testid="plushkin-refine-menu"
                  className={`lsm-floating-surface animate-lsm-pop absolute bottom-full z-30 mb-1.5 flex flex-wrap items-center gap-1 rounded-xl border border-line-strong bg-surface-elevated p-1 shadow-xl ${
                    compact ? "right-0 w-44" : "left-0"
                  }`}
                >
                  {REFINEMENT_ITEMS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`plushkin-refine-${item.id}`}
                      onClick={() => {
                        setRefineOpen(false);
                        onRegenerate({ refinement: item.id });
                      }}
                      className="whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium text-fg-secondary transition-colors hover:bg-accent-soft hover:text-accent"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {(Boolean(authToken) ||
            (typeof window !== "undefined" && "speechSynthesis" in window)) && (
            <button
              type="button"
              data-testid="plushkin-tts-btn"
              onClick={() => void handleToggleSpeak()}
              title={speaking ? "Остановить озвучку" : "Озвучить ответ"}
              aria-label={speaking ? "Остановить озвучку" : "Озвучить ответ"}
              className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition-colors ${
                speaking
                  ? "border-accent/45 bg-accent-soft text-accent"
                  : "border-line bg-tint text-fg-secondary hover:bg-tint-strong hover:text-fg"
              }`}
            >
              {speaking ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            </button>
          )}
        </div>

        {onFeedback && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              data-testid="plushkin-feedback-up"
              aria-label="Полезный ответ"
              aria-pressed={currentFeedback === "up"}
              onClick={() => onFeedback(currentFeedback === "up" ? null : "up")}
              className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition-colors ${
                currentFeedback === "up"
                  ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                  : "border-line bg-tint text-fg-muted hover:bg-tint-strong hover:text-fg"
              }`}
            >
              <ThumbsUp className="h-3 w-3" />
            </button>
            <button
              type="button"
              data-testid="plushkin-feedback-down"
              aria-label="Ответ требует улучшения"
              aria-pressed={currentFeedback === "down"}
              onClick={() => onFeedback(currentFeedback === "down" ? null : "down")}
              className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition-colors ${
                currentFeedback === "down"
                  ? "border-rose-500/45 bg-rose-500/15 text-rose-600 dark:text-rose-400"
                  : "border-line bg-tint text-fg-muted hover:bg-tint-strong hover:text-fg"
              }`}
            >
              <ThumbsDown className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>

      {canInteract && followUps.length > 0 && onSendFollowUp && (
        <div className="space-y-1.5 pt-1" data-testid="plushkin-followups">
          <div className="text-[10px] font-medium text-fg-muted">Продолжить диалог:</div>
          <div className="flex flex-wrap gap-1.5">
            {followUps.map((prompt) => (
              <button
                key={prompt}
                type="button"
                data-testid="plushkin-followup-chip"
                onClick={() => onSendFollowUp(prompt)}
                className="inline-flex max-w-full items-center gap-1.5 rounded-xl border border-line bg-surface-subtle px-2.5 py-1.5 text-left text-xs text-fg-secondary transition-all hover:border-accent/45 hover:bg-accent-soft hover:text-fg"
              >
                <CornerDownRight className="h-3 w-3 shrink-0 text-accent" />
                <span className="truncate">{prompt}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
});
