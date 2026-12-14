import {
  type ClientSttMode,
  findTtsVoicePreset,
  PLUSHKIN_MODE_CATALOG,
  type PlushkinResponseMode,
  type PlushkinSlashCommandDef,
  type SpeakerTalkTimeDTO,
  type TranscriptUtteranceDTO,
  TTS_VOICE_CATALOG,
  type TtsEngine,
} from "@lsm/shared/client";
import {
  AlertTriangle,
  Brain,
  ChevronDown,
  ChevronUp,
  Globe,
  Lock,
  Mic,
  MicOff,
  Send,
  Slash,
  SlidersHorizontal,
  Users,
  Volume2,
  X,
  Zap,
} from "lucide-react";
import { type FormEvent, type KeyboardEvent, useMemo, useRef, useState } from "react";
import { filterSlashCommands, PlushkinSlashMenu } from "../chat/PlushkinComposerControls";

const COMPACT_MODE_ICON: Record<PlushkinResponseMode, typeof Zap> = {
  fast: Zap,
  thinking: Brain,
  deep_search: Globe,
};

const VOICE_GROUPS = [
  { label: "Студийный HD", filter: (e: TtsEngine) => e === "teratts_v2" },
  { label: "Быстрый нейронный", filter: (e: TtsEngine) => e === "silero_v5" },
  { label: "Дополнительные", filter: (e: TtsEngine) => e === "piper" || e === "edge_neural" },
] as const;

const STT_SHORT_LABEL: Record<string, string> = {
  auto: "Авто",
  server_vad: "Серверное",
  whisper_local: "Серверное",
  web_speech: "Браузер",
  off: "Выкл",
};

const formatHumanVoiceName = (shortLabel?: string | null) =>
  shortLabel
    ?.replace(/^[^·]+·\s*/u, "")
    .replace(/\s*\([^)]*\)\s*/g, "")
    .trim() || "Стандартный";

export function PlushkinAudioSettingsSection({
  sttMode,
  onChangeSttMode,
  sttStatusState,
  interimCaption,
  interimWakeDetected,
  ttsVoice,
  canChangeVoice,
  voiceChanging,
  onChangeVoice,
}: {
  sttMode: ClientSttMode;
  onChangeSttMode: (mode: ClientSttMode) => void;
  sttStatusState: "idle" | "loading_model" | "listening" | "error";
  interimCaption: string;
  interimWakeDetected: boolean;
  ttsVoice?: string;
  canChangeVoice: boolean;
  voiceChanging: boolean;
  onChangeVoice?: (engine: TtsEngine, voice: string) => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);
  const activeVoicePreset = findTtsVoicePreset(ttsVoice);
  const voiceName = formatHumanVoiceName(activeVoicePreset?.shortLabel);
  const sttLabel = STT_SHORT_LABEL[sttMode] ?? "Авто";

  return (
    <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] min-w-0">
      <button
        type="button"
        data-testid="plushkin-audio-settings-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((p) => !p)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/[0.04] transition cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          <span className="truncate font-medium">Аудио и голос</span>
        </span>
        <span className="inline-flex items-center gap-1.5 shrink-0 text-[11px] text-zinc-400">
          <span>
            {sttLabel} · {voiceName}
          </span>
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </span>
      </button>

      {interimCaption && (
        <div
          className={`mx-3 mb-2 rounded-lg px-2.5 py-1.5 text-[11px] break-words [overflow-wrap:anywhere] ${
            interimWakeDetected
              ? "bg-blue-500/15 text-blue-100 border border-blue-400/30"
              : "bg-white/[0.04] text-zinc-300"
          }`}
        >
          {interimWakeDetected && (
            <span className="mr-1.5 font-semibold text-blue-300">[Плюшкин]</span>
          )}
          {interimCaption}
        </div>
      )}

      {expanded && (
        <div className="border-t border-white/[0.07] px-3 py-2.5 space-y-2.5 min-w-0">
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-center gap-2">
            <span className="inline-flex items-center gap-1.5 min-w-0 text-xs text-zinc-300">
              {sttStatusState === "listening" ? (
                <Mic className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              ) : (
                <MicOff className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
              )}
              <span className="truncate">Распознавание</span>
            </span>
            <select
              data-testid="client-stt-mode-select"
              value={sttMode === "whisper_local" ? "server_vad" : sttMode}
              onChange={(e) => onChangeSttMode(e.target.value as ClientSttMode)}
              className="h-7 w-full min-w-0 rounded-md border border-white/[0.09] bg-surface px-2 text-[11px] text-zinc-100 focus:border-blue-500/60 focus:outline-none"
            >
              <option value="auto">Авто</option>
              <option value="server_vad">Серверное</option>
              <option value="web_speech">Браузер</option>
              <option value="off">Выкл</option>
            </select>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 min-w-0 text-xs text-zinc-300">
              <Volume2 className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
              <span className="truncate">Голос</span>
            </span>
            {canChangeVoice && onChangeVoice ? (
              <select
                data-testid="plushkin-drawer-voice-select"
                aria-label="Выбор голоса Плюшкина"
                disabled={voiceChanging}
                value={activeVoicePreset?.id ?? ""}
                onChange={(e) => {
                  const p = findTtsVoicePreset(e.target.value);
                  if (p) void onChangeVoice(p.engine, p.id);
                }}
                className="h-7 w-full min-w-0 rounded-md border border-white/[0.09] bg-surface px-2 text-[11px] text-zinc-100 disabled:opacity-50 focus:border-blue-500/60 focus:outline-none"
              >
                {!activeVoicePreset && ttsVoice && <option value="">{ttsVoice}</option>}
                {VOICE_GROUPS.map((g) => (
                  <optgroup key={g.label} label={g.label}>
                    {TTS_VOICE_CATALOG.filter((v) => g.filter(v.engine)).map((v) => (
                      <option key={v.id} value={v.id}>
                        {formatHumanVoiceName(v.shortLabel)}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            ) : (
              <span
                data-testid="plushkin-drawer-voice-badge"
                className="truncate text-right text-xs text-zinc-300"
              >
                {voiceName}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function PlushkinDrawerCommandBar({
  value,
  onChange,
  sending,
  aiMode,
  onChangeAiMode,
  privateMode = false,
  onTogglePrivateMode,
  onSubmitPrompt,
}: {
  value: string;
  onChange: (next: string) => void;
  sending: boolean;
  aiMode: PlushkinResponseMode;
  onChangeAiMode: (mode: PlushkinResponseMode) => void;
  privateMode?: boolean;
  onTogglePrivateMode?: (next: boolean) => void;
  onSubmitPrompt: (text: string, modeOverride?: PlushkinResponseMode) => Promise<void>;
}) {
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const slashMatch = useMemo(() => {
    const m = /^(\/[^\s]*)$/u.exec(value);
    return m ? m[1]! : null;
  }, [value]);
  const slashItems = useMemo(
    () => (slashMatch ? filterSlashCommands(slashMatch) : []),
    [slashMatch],
  );
  const showSlash = Boolean(slashMatch && slashItems.length > 0 && !slashDismissed);

  const selectSlash = (cmd: PlushkinSlashCommandDef) => {
    if (cmd.mode) onChangeAiMode(cmd.mode);
    onChange(`${cmd.command} `);
    setSlashDismissed(false);
    setSlashIndex(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!showSlash) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSlashIndex((p) => (p + 1) % slashItems.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSlashIndex((p) => (p - 1 + slashItems.length) % slashItems.length);
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      const picked = slashItems[slashIndex % slashItems.length] ?? slashItems[0];
      if (picked) selectSlash(picked);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setSlashDismissed(true);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed || sending) return;
    void onSubmitPrompt(trimmed);
  };

  return (
    <div className="relative border-t border-white/[0.08] bg-surface-subtle shrink-0">
      {showSlash && slashMatch && (
        <PlushkinSlashMenu
          query={slashMatch}
          activeIndex={slashIndex}
          includeMeeting
          onHoverIndex={setSlashIndex}
          onSelect={selectSlash}
        />
      )}

      <div className="flex items-center justify-between gap-1 border-b border-white/[0.06] px-2 py-1.5">
        <fieldset
          aria-label="Режим ответа Плюшкина"
          className="m-0 inline-flex shrink-0 items-center gap-0.5 rounded-lg border-0 bg-white/[0.05] p-0.5"
        >
          {PLUSHKIN_MODE_CATALOG.map((item) => {
            const Icon = COMPACT_MODE_ICON[item.id];
            const active = aiMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                data-testid={`plushkin-mode-${item.id}`}
                title={item.description}
                onClick={() => onChangeAiMode(item.id)}
                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium transition cursor-pointer ${
                  active
                    ? "bg-blue-600 text-white shadow-xs"
                    : "text-zinc-300 hover:bg-white/[0.08] hover:text-white"
                }`}
              >
                <Icon className="h-2.5 w-2.5" />
                <span>{item.shortLabel}</span>
              </button>
            );
          })}
        </fieldset>

        <div className="flex shrink-0 items-center gap-1">
          {onTogglePrivateMode && (
            <button
              type="button"
              data-testid={privateMode ? "plushkin-scope-public-btn" : "plushkin-scope-private-btn"}
              aria-pressed={privateMode}
              onClick={() => onTogglePrivateMode(!privateMode)}
              title={
                privateMode
                  ? "Приватный режим (видите только вы) — нажмите, чтобы писать в чат встречи"
                  : "Публичный режим (в чат встречи) — нажмите для приватного вопроса"
              }
              className={`inline-flex h-6 items-center gap-1 rounded-md border px-1.5 text-[10px] font-medium transition cursor-pointer ${
                privateMode
                  ? "border-indigo-400/45 bg-indigo-500/25 text-indigo-100"
                  : "border-white/[0.09] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08] hover:text-white"
              }`}
            >
              {privateMode ? <Lock className="h-2.5 w-2.5" /> : <Users className="h-2.5 w-2.5" />}
              <span>{privateMode ? "Приватно" : "В чат"}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="plushkin-slash-trigger"
            onClick={() => {
              onChange("/");
              setSlashDismissed(false);
              setSlashIndex(0);
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
            title="Slash-команды Плюшкина (/)"
            aria-label="Slash-команды Плюшкина"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-white/[0.09] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08] hover:text-white transition cursor-pointer"
          >
            <Slash className="h-3 w-3 text-blue-400" />
          </button>
        </div>
      </div>

      <form onSubmit={handleFormSubmit} className="px-2.5 py-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <input
            ref={inputRef}
            type="text"
            enterKeyHint="send"
            data-testid="plushkin-command-input"
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
              if (slashDismissed) setSlashDismissed(false);
            }}
            onKeyDown={handleKeyDown}
            placeholder={
              privateMode
                ? "Приватный вопрос (только вам)..."
                : "Спросите Плюшкина или введите /..."
            }
            className="h-9 flex-1 min-w-0 rounded-lg border border-white/[0.09] bg-surface px-3 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-blue-500/60 focus:outline-none"
          />
          <button
            type="submit"
            data-testid="plushkin-command-send"
            disabled={sending || !value.trim()}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white disabled:opacity-40 cursor-pointer transition ${
              privateMode ? "bg-indigo-600 hover:bg-indigo-500" : "bg-blue-600 hover:bg-blue-500"
            }`}
            title={privateMode ? "Спросить Плюшкина приватно" : "Отправить Плюшкину"}
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </div>
  );
}

export function deriveClientTalkTime(segments: TranscriptUtteranceDTO[]): SpeakerTalkTimeDTO[] {
  if (!segments.length) return [];
  const agg = new Map<
    string,
    {
      speakerIdentity: string;
      speakerName: string;
      speakerTier: string;
      utteranceCount: number;
      rawSeconds: number;
    }
  >();
  for (const seg of segments) {
    if (!seg.isFinal || !seg.text.trim()) continue;
    const sMs = Date.parse(seg.startedAt ?? "");
    const eMs = Date.parse(seg.endedAt ?? "");
    const raw = Number.isFinite(sMs) && Number.isFinite(eMs) ? Math.max(0, (eMs - sMs) / 1000) : 0;
    const est =
      raw >= 0.8 && raw <= 180
        ? raw
        : Math.max(1, seg.text.trim().split(/\s+/).filter(Boolean).length * 0.45);
    const key = seg.speakerIdentity || seg.speakerName || "speaker";
    const cur = agg.get(key);
    if (cur) {
      cur.utteranceCount += 1;
      cur.rawSeconds += est;
    } else
      agg.set(key, {
        speakerIdentity: key,
        speakerName: seg.speakerName || "Участник",
        speakerTier: seg.speakerTier ?? "internal",
        utteranceCount: 1,
        rawSeconds: est,
      });
  }
  const list = Array.from(agg.values()).map((it) => ({
    ...it,
    estimatedSeconds: Math.max(1, Math.round(it.rawSeconds)),
  }));
  const total = list.reduce((s, it) => s + it.estimatedSeconds, 0);
  return list
    .map((it) => ({
      ...it,
      sharePct: total > 0 ? Math.round((it.estimatedSeconds / total) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.estimatedSeconds - a.estimatedSeconds || b.utteranceCount - a.utteranceCount);
}

export function DrawerErrorBanner({
  message,
  onDismiss,
  testId,
  ariaLabel,
  icon,
}: {
  message: string;
  onDismiss: () => void;
  testId?: string;
  ariaLabel?: string;
  icon?: boolean;
}) {
  return (
    <div
      role={testId ? "alert" : undefined}
      data-testid={testId}
      className="flex items-start justify-between gap-2 rounded-xl border border-rose-400/35 bg-rose-500/15 px-3 py-2 text-xs text-rose-200 min-w-0"
    >
      <span className="inline-flex items-start gap-2 min-w-0">
        {icon && <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" />}
        <span className="break-words [overflow-wrap:anywhere]">{message}</span>
      </span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={ariaLabel}
        className="shrink-0 rounded p-0.5 text-rose-300 hover:bg-white/10 hover:text-white cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
