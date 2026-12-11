import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  Sparkles,
  X,
} from "lucide-react";
import type { AiMeetingDraftResponseDTO } from "@lsm/shared";
import { api } from "../api";
import { isWebSpeechSupported } from "../lib/clientStt";

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      0: { transcript: string; confidence: number };
    };
  };
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionCtor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const EXAMPLE_PROMPTS = [
  "Завтра в 15:00 на 45 минут — синк по релизу",
  "Свободное окно сегодня на час по архитектуре",
  "Еженедельно в понедельник в 11:00 на 30 минут — планёрка",
];

export interface AiMeetingDraftBarProps {
  token: string;
  timezone: string;
  activeDraft?: AiMeetingDraftResponseDTO | null;
  draftTitle?: string;
  draftDescription?: string;
  onChangeDraftTitle?: (title: string) => void;
  onChangeDraftDescription?: (description: string) => void;
  onDraftGenerated: (result: AiMeetingDraftResponseDTO) => void;
  onClearDraft?: () => void;
  onProceedWithDraft?: () => void;
  compact?: boolean;
  autoFocus?: boolean;
}

export function AiMeetingDraftBar({
  token,
  timezone,
  activeDraft,
  draftTitle,
  draftDescription,
  onChangeDraftTitle,
  onChangeDraftDescription,
  onDraftGenerated,
  onClearDraft,
  onProceedWithDraft,
  compact = false,
  autoFocus = false,
}: AiMeetingDraftBarProps) {
  const [prompt, setPrompt] = useState("");
  const [interimVoice, setInterimVoice] = useState("");
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const speechSupported = isWebSpeechSupported();

  const stopListening = useCallback(() => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // Ignore stop errors
      }
    }
    setListening(false);
    setInterimVoice("");
  }, []);

  useEffect(() => {
    return () => {
      stopListening();
    };
  }, [stopListening]);

  useEffect(() => {
    if (autoFocus) {
      inputRef.current?.focus();
    }
  }, [autoFocus]);

  const toggleVoiceInput = useCallback(() => {
    setVoiceError(null);
    setError(null);
    if (listening) {
      stopListening();
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceError("Браузерный голосовой ввод недоступен в этом браузере — введите запрос текстом.");
      return;
    }

    try {
      const rec = new Ctor();
      rec.lang = "ru-RU";
      rec.continuous = true;
      rec.interimResults = true;

      rec.onresult = (ev) => {
        let finalChunk = "";
        let interimChunk = "";
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const item = ev.results[i];
          if (!item) continue;
          const text = item[0]?.transcript?.trim() ?? "";
          if (!text) continue;
          if (item.isFinal) {
            finalChunk += (finalChunk ? " " : "") + text;
          } else {
            interimChunk += (interimChunk ? " " : "") + text;
          }
        }
        if (finalChunk) {
          setPrompt((prev) => {
            const base = prev.trim();
            return base ? `${base} ${finalChunk}` : finalChunk;
          });
        }
        setInterimVoice(interimChunk);
      };

      rec.onerror = (ev) => {
        const code = ev?.error ?? "unknown";
        if (code === "not-allowed" || code === "service-not-allowed") {
          setVoiceError("Нет доступа к микрофону. Разрешите микрофон в браузере или введите текстом.");
        } else if (code === "network") {
          setVoiceError("Сервис распознавания речи недоступен. Введите запрос текстом или используйте системную диктовку.");
        } else if (code !== "aborted" && code !== "no-speech") {
          setVoiceError(`Ошибка голосового ввода (${code}).`);
        }
        stopListening();
      };

      rec.onend = () => {
        recognitionRef.current = null;
        setListening(false);
        setInterimVoice("");
      };

      recognitionRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setVoiceError("Не удалось запустить голосовой ввод.");
      stopListening();
    }
  }, [listening, stopListening]);

  const handleGenerate = useCallback(
    async (overridePrompt?: string) => {
      const combined = (overridePrompt ?? `${prompt} ${interimVoice}`).trim();
      if (combined.length < 2) {
        setError("Опишите встречу: тему, участников и желаемое время.");
        return;
      }
      if (listening) {
        stopListening();
      }
      setGenerating(true);
      setError(null);
      setVoiceError(null);
      try {
        const res = await api.generateAiMeetingDraft(token, {
          prompt: combined,
          timezone,
          referenceNowIso: new Date().toISOString(),
          preferFreeSlot: true,
        });
        setPrompt(combined);
        onDraftGenerated(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось собрать черновик встречи");
      } finally {
        setGenerating(false);
      }
    },
    [interimVoice, listening, onDraftGenerated, prompt, stopListening, timezone, token],
  );

  const displayValue = interimVoice
    ? `${prompt}${prompt && !prompt.endsWith(" ") ? " " : ""}${interimVoice}`
    : prompt;

  return (
    <div
      data-testid="ai-meeting-draft-bar"
      className="rounded-xl border border-white/[0.09] bg-[var(--lsm-surface)] px-3 py-2.5 space-y-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-slate-200">
          <Sparkles className="h-3.5 w-3.5 text-[var(--lsm-accent)]" />
          <span>ИИ-черновик</span>
        </div>

        <div className="relative flex min-w-[220px] flex-1 items-center gap-1.5">
          <input
            ref={inputRef}
            type="text"
            data-testid="ai-draft-prompt-input"
            value={displayValue}
            disabled={generating}
            onChange={(e) => {
              setInterimVoice("");
              setPrompt(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleGenerate();
              }
            }}
            placeholder="Например: Завтра в 15:00 с Дмитрием и Еленой на 45 мин — синк по релизу"
            className="h-8 w-full rounded-lg border border-white/[0.09] bg-[var(--lsm-bg)] px-3 pr-9 text-xs text-slate-100 placeholder:text-slate-500 focus:border-[var(--lsm-accent)] focus:outline-none disabled:opacity-60"
          />
          <button
            type="button"
            data-testid="ai-draft-mic-btn"
            disabled={generating}
            onClick={toggleVoiceInput}
            title={
              !speechSupported
                ? "Браузерный голосовой ввод недоступен в этом браузере"
                : listening
                  ? "Остановить голосовую диктовку"
                  : "Надиктовать встречу голосом (Web Speech)"
            }
            className={`absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md transition ${
              listening
                ? "bg-rose-500/20 text-rose-400 ring-1 ring-rose-500/50"
                : speechSupported
                  ? "text-slate-400 hover:bg-white/[0.08] hover:text-slate-100"
                  : "text-slate-600 hover:text-slate-400"
            }`}
          >
            {listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
          </button>
        </div>

        <button
          type="button"
          data-testid="ai-draft-generate-btn"
          disabled={generating || displayValue.trim().length < 2}
          onClick={() => void handleGenerate()}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--lsm-accent)] px-3 text-xs font-medium text-white hover:bg-[var(--lsm-accent-hover)] disabled:opacity-50 transition"
        >
          {generating ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Анализ...</span>
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5" />
              <span>Собрать драфт</span>
            </>
          )}
        </button>
      </div>

      {listening && (
        <div
          data-testid="ai-draft-listening-indicator"
          className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200"
        >
          <span className="inline-flex items-center gap-2">
            <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
            Слушаю… продиктуйте тему, участников, дату и время встречи
          </span>
          <button
            type="button"
            onClick={() => void handleGenerate()}
            className="shrink-0 rounded-md bg-rose-500/25 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-rose-500/40"
          >
            Готово
          </button>
        </div>
      )}

      {!compact && !activeDraft && !listening && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] text-slate-500">Примеры:</span>
          {EXAMPLE_PROMPTS.map((sample) => (
            <button
              key={sample}
              type="button"
              onClick={() => {
                setPrompt(sample);
                void handleGenerate(sample);
              }}
              className="rounded-md border border-white/[0.07] bg-[var(--lsm-surface-elevated)] px-2 py-0.5 text-[10px] text-slate-400 hover:border-white/[0.15] hover:text-slate-200 transition"
            >
              {sample}
            </button>
          ))}
        </div>
      )}

      {(error || voiceError) && (
        <div
          data-testid="ai-draft-error"
          className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
          <span>{error || voiceError}</span>
        </div>
      )}

      {activeDraft && (
        <div
          data-testid="ai-draft-summary-card"
          className="rounded-lg border border-white/[0.08] bg-[var(--lsm-surface-elevated)] px-3 py-2 space-y-2"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1 font-medium text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Черновик готов
                </span>
                <span className="text-slate-400">{activeDraft.reasoning}</span>
              </div>

              {onChangeDraftTitle ? (
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  <input
                    type="text"
                    data-testid="ai-draft-title-input"
                    value={draftTitle ?? activeDraft.draft.title}
                    onChange={(e) => onChangeDraftTitle(e.target.value)}
                    placeholder="Название встречи"
                    className="h-7 rounded-md border border-white/[0.08] bg-[var(--lsm-bg)] px-2.5 text-xs font-medium text-slate-100 focus:border-[var(--lsm-accent)] focus:outline-none"
                  />
                  {onChangeDraftDescription && (
                    <input
                      type="text"
                      data-testid="ai-draft-description-input"
                      value={draftDescription ?? activeDraft.draft.description}
                      onChange={(e) => onChangeDraftDescription(e.target.value)}
                      placeholder="Повестка / описание"
                      className="h-7 rounded-md border border-white/[0.08] bg-[var(--lsm-bg)] px-2.5 text-xs text-slate-300 placeholder:text-slate-500 focus:border-[var(--lsm-accent)] focus:outline-none"
                    />
                  )}
                </div>
              ) : (
                <div className="text-xs font-medium text-slate-100">{activeDraft.draft.title}</div>
              )}

              {activeDraft.unresolvedMentions.length > 0 && (
                <div className="text-[11px] text-amber-300">
                  Не найдены в каталоге: {activeDraft.unresolvedMentions.join(", ")} — добавьте вручную ниже.
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {onProceedWithDraft && (
                <button
                  type="button"
                  data-testid="ai-draft-proceed-btn"
                  onClick={onProceedWithDraft}
                  className="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--lsm-accent)] px-2.5 text-[11px] font-medium text-white hover:bg-[var(--lsm-accent-hover)] transition"
                >
                  <span>Оформить встречу</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              )}
              {onClearDraft && (
                <button
                  type="button"
                  onClick={onClearDraft}
                  aria-label="Сбросить черновик"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-white/[0.08] hover:text-white transition"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
