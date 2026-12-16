import type { ChatMessageDTO, ReplyPreviewDTO } from "@lsm/shared/client";
import {
  ChartBar,
  Paperclip,
  Pencil,
  PenLine,
  Quote,
  Send,
  Sparkles,
  Trash2,
  Type,
  X,
} from "lucide-react";
import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import { getAudioContextCtor } from "../../lib/soundEffects";
import { formatMessagePreview } from "./chatUtils";

export interface ComposerMentionOption {
  id: string;
  insertName: string;
  label: string;
  sublabel?: string;
  isAi?: boolean;
}

export function ComposerMentionDropdown({
  items,
  activeIndex,
  onHover,
  onSelect,
}: {
  items: ComposerMentionOption[];
  activeIndex: number;
  onHover: (idx: number) => void;
  onSelect: (insertName: string) => void;
}) {
  return (
    <div
      data-testid="mention-autocomplete-dropdown"
      className="lsm-floating-surface absolute bottom-full left-3 right-3 z-30 mb-1.5 max-h-56 overflow-y-auto rounded-xl border border-line-strong bg-surface/95 p-1 shadow-xl backdrop-blur-md"
    >
      {items.map((item, idx) => (
        <button
          key={item.id}
          type="button"
          data-testid={`mention-option-${item.insertName}`}
          onMouseEnter={() => onHover(idx)}
          onMouseDown={(e) => {
            e.preventDefault();
            onSelect(item.insertName);
          }}
          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${idx === activeIndex ? "bg-accent-soft text-accent" : "text-fg-secondary hover:bg-tint-strong hover:text-fg"}`}
        >
          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
            {item.isAi && <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent" />}
            <span className="truncate">{item.label}</span>
          </span>
          {item.sublabel && (
            <span className="shrink-0 truncate text-[11px] text-fg-muted">{item.sublabel}</span>
          )}
        </button>
      ))}
    </div>
  );
}

export function ComposerReplyEditBanner({
  editingMessage,
  replyTo,
  onCancelEdit,
  onCancelReply,
}: {
  editingMessage: ChatMessageDTO | null;
  replyTo: ReplyPreviewDTO | null;
  onCancelEdit: () => void;
  onCancelReply: () => void;
}) {
  if (!editingMessage && !replyTo) return null;
  return (
    <div
      data-testid={editingMessage ? "edit-banner" : "reply-banner"}
      className="flex items-center justify-between gap-2 border-b border-line bg-surface-subtle px-4 py-2 text-xs"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={`h-7 w-0.5 shrink-0 rounded-full ${editingMessage ? "bg-amber-400" : "bg-accent"}`}
        />
        {editingMessage && <Pencil className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
        {!editingMessage && replyTo?.quoteText && (
          <Quote className="h-3.5 w-3.5 shrink-0 text-accent" />
        )}
        <div className="min-w-0">
          <div className={`font-semibold ${editingMessage ? "text-amber-400" : "text-accent"}`}>
            {editingMessage
              ? "Редактирование сообщения"
              : replyTo?.quoteText
                ? `Цитата · ${replyTo.senderName}`
                : `Ответ ${replyTo!.senderName}`}
          </div>
          <div className="truncate text-fg-secondary">
            {editingMessage
              ? editingMessage.content
              : replyTo?.quoteText
                ? `«${replyTo.quoteText}»`
                : formatMessagePreview(replyTo!.type, replyTo!.content)}
          </div>
        </div>
      </div>
      <button
        type="button"
        data-testid={editingMessage ? "cancel-edit-btn" : undefined}
        onClick={editingMessage ? onCancelEdit : onCancelReply}
        title={editingMessage ? "Отменить редактирование (Esc)" : "Отменить ответ"}
        className="shrink-0 rounded-full p-1 text-fg-muted transition-colors hover:bg-tint-strong hover:text-fg"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

const DEFAULT_BARS = [
  { id: "def-0", amp: 18 },
  { id: "def-1", amp: 28 },
  { id: "def-2", amp: 42 },
  { id: "def-3", amp: 24 },
  { id: "def-4", amp: 36 },
  { id: "def-5", amp: 52 },
  { id: "def-6", amp: 30 },
  { id: "def-7", amp: 22 },
  { id: "def-8", amp: 44 },
  { id: "def-9", amp: 34 },
  { id: "def-10", amp: 26 },
  { id: "def-11", amp: 40 },
];

const formatRecordingTimer = (sec: number) =>
  `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

function downsampleWaveform(samples: number[], targetBars = 28): number[] {
  if (samples.length === 0)
    return Array.from({ length: targetBars }, (_, i) => 20 + ((i * 19) % 55));
  return Array.from({ length: targetBars }, (_, i) => {
    const start = Math.floor((i * samples.length) / targetBars);
    const end = Math.max(start + 1, Math.floor(((i + 1) * samples.length) / targetBars));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end && j < samples.length; j += 1) {
      sum += samples[j]!;
      count += 1;
    }
    return Math.max(12, Math.min(100, Math.round(count > 0 ? sum / count : 18)));
  });
}

export function useVoiceRecorder({
  conversationId,
  canPost,
  disabled,
  onBeforeStart,
  onError,
  onSendVoice,
}: {
  conversationId: string;
  canPost: boolean;
  disabled: boolean;
  onBeforeStart: () => void;
  onError: (msg: string | null) => void;
  onSendVoice: (voiceFile: File, durationSec: number, waveform: number[]) => Promise<void>;
}) {
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [liveWaveform, setLiveWaveform] = useState<Array<{ id: string; amp: number }>>([]);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingSamplesRef = useRef<number[]>([]);
  const recordingStartedAtRef = useRef(0);
  const recordingTimerRef = useRef<number | null>(null);
  const recordingSampleTimerRef = useRef<number | null>(null);
  const shouldSendRecordingRef = useRef(false);
  const recordingStartingRef = useRef(false);
  const recordingSessionIdRef = useRef(0);

  const cleanup = useCallback(() => {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (recordingSampleTimerRef.current !== null) {
      window.clearInterval(recordingSampleTimerRef.current);
      recordingSampleTimerRef.current = null;
    }
    if (audioContextRef.current) {
      void audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    if (recordingStreamRef.current) {
      for (const t of recordingStreamRef.current.getTracks()) t.stop();
      recordingStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
  }, []);

  useEffect(() => {
    if (!conversationId) return;
    return () => {
      recordingSessionIdRef.current += 1;
      recordingStartingRef.current = false;
      shouldSendRecordingRef.current = false;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          /* ignore */
        }
      }
      cleanup();
    };
  }, [conversationId, cleanup]);

  const start = async () => {
    if (!canPost || isRecordingVoice || recordingStartingRef.current || disabled) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      onError("Ваш браузер не поддерживает запись голосовых сообщений");
      return;
    }
    recordingStartingRef.current = true;
    const mySessionId = ++recordingSessionIdRef.current;
    onError(null);
    onBeforeStart();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (mySessionId !== recordingSessionIdRef.current) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      recordingStreamRef.current = stream;
      const supportedMime =
        ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"].find((t) =>
          MediaRecorder.isTypeSupported(t),
        ) ?? "";
      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);
      recordingChunksRef.current = [];
      recordingSamplesRef.current = [];
      recordingStartedAtRef.current = Date.now();
      shouldSendRecordingRef.current = false;
      recorder.ondataavailable = (ev) => {
        if (ev.data?.size > 0) recordingChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const shouldSend = shouldSendRecordingRef.current;
        const chunks = [...recordingChunksRef.current];
        const samples = [...recordingSamplesRef.current];
        const elapsedSec = Math.max(
          1,
          Math.round((Date.now() - recordingStartedAtRef.current) / 1000),
        );
        const finalMime = recorder.mimeType || supportedMime || "audio/webm";
        cleanup();
        setIsRecordingVoice(false);
        setRecordingSeconds(0);
        setLiveWaveform([]);
        if (!shouldSend || chunks.length === 0) return;
        const ext = finalMime.includes("mp4") ? "m4a" : finalMime.includes("ogg") ? "ogg" : "webm";
        void onSendVoice(
          new File([new Blob(chunks, { type: finalMime })], `voice-${Date.now()}.${ext}`, {
            type: finalMime.split(";")[0] || "audio/webm",
          }),
          elapsedSec,
          downsampleWaveform(samples, 28),
        );
      };
      try {
        const AudioCtx = getAudioContextCtor();
        if (AudioCtx) {
          const audioCtx = new AudioCtx();
          audioContextRef.current = audioCtx;
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          audioCtx.createMediaStreamSource(stream).connect(analyser);
          const dataArr = new Uint8Array(analyser.frequencyBinCount);
          recordingSampleTimerRef.current = window.setInterval(() => {
            analyser.getByteTimeDomainData(dataArr);
            let sumSq = 0;
            for (let i = 0; i < dataArr.length; i += 1) {
              const norm = (dataArr[i]! - 128) / 128;
              sumSq += norm * norm;
            }
            const level = Math.max(
              12,
              Math.min(100, Math.round(Math.sqrt(sumSq / dataArr.length) * 360)),
            );
            recordingSamplesRef.current.push(level);
            const sampleId = `wf-${recordingSamplesRef.current.length}`;
            setLiveWaveform((prev) => [...prev.slice(-27), { id: sampleId, amp: level }]);
          }, 120);
        }
      } catch {
        /* fallback if Web Audio API unavailable */
      }
      mediaRecorderRef.current = recorder;
      recorder.start(250);
      recordingStartingRef.current = false;
      setIsRecordingVoice(true);
      setRecordingSeconds(0);
      setLiveWaveform([]);
      recordingTimerRef.current = window.setInterval(
        () => setRecordingSeconds(Math.floor((Date.now() - recordingStartedAtRef.current) / 1000)),
        250,
      );
    } catch (err) {
      recordingStartingRef.current = false;
      cleanup();
      setIsRecordingVoice(false);
      onError(
        err instanceof Error
          ? `Нет доступа к микрофону: ${err.message}`
          : "Нет доступа к микрофону",
      );
    }
  };

  const stop = (send: boolean) => {
    shouldSendRecordingRef.current = send;
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    else {
      cleanup();
      setIsRecordingVoice(false);
      setRecordingSeconds(0);
      setLiveWaveform([]);
    }
  };

  return { isRecordingVoice, recordingSeconds, liveWaveform, start, stop };
}

export function VoiceRecordingBar({
  recordingSeconds,
  liveWaveform,
  onCancel,
  onSend,
}: {
  recordingSeconds: number;
  liveWaveform: Array<{ id: string; amp: number }>;
  onCancel: () => void;
  onSend: () => void;
}) {
  return (
    <div data-testid="voice-recording-bar" className="flex items-center gap-2.5 px-3 py-2.5">
      <button
        type="button"
        data-testid="voice-cancel-btn"
        onClick={onCancel}
        title="Отменить запись"
        className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-red-500/30 bg-red-500/15 text-red-300 transition-colors hover:bg-red-500/25 hover:text-red-100"
      >
        <Trash2 className="h-4 w-4" />
      </button>
      <div className="flex min-w-0 flex-1 items-center gap-3 rounded-full border border-red-500/30 bg-canvas px-3.5 py-2">
        <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500" />
        <span
          data-testid="voice-recording-timer"
          className="shrink-0 font-mono text-xs font-semibold text-red-300"
        >
          {formatRecordingTimer(recordingSeconds)}
        </span>
        <div className="flex h-5 min-w-0 flex-1 items-end gap-[2px] overflow-hidden">
          {(liveWaveform.length > 0 ? liveWaveform : DEFAULT_BARS).map((bar) => (
            <span
              key={bar.id}
              style={{ height: `${Math.max(18, Math.min(100, bar.amp))}%` }}
              className="w-1 flex-1 rounded-full bg-sky-400/80 transition-all duration-100"
            />
          ))}
        </div>
      </div>
      <button
        type="button"
        data-testid="voice-send-btn"
        onClick={onSend}
        title="Отправить голосовое"
        className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent text-white shadow-md shadow-sky-500/25 transition hover:bg-accent-hover active:scale-95"
      >
        <Send className="h-4 w-4" />
      </button>
    </div>
  );
}

export function ComposerMobileMoreMenu({
  allowPolls,
  isEmployee,
  onAttach,
  onFormat,
  onOpenRichEditor,
  onOpenPoll,
}: {
  allowPolls: boolean;
  isEmployee: boolean;
  onAttach: () => void;
  onFormat: (e: MouseEvent<HTMLButtonElement>) => void;
  onOpenRichEditor?: () => void;
  onOpenPoll: () => void;
}) {
  return (
    <div className="animate-lsm-popover absolute bottom-full left-0 z-40 mb-2 w-48 rounded-xl border border-line-strong bg-surface p-1 text-xs text-fg shadow-xl">
      <button
        type="button"
        onClick={onAttach}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition hover:bg-surface-hover"
      >
        <Paperclip className="h-3.5 w-3.5 text-fg-muted" />
        <span>Прикрепить файл</span>
      </button>
      <button
        type="button"
        onClick={onFormat}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition hover:bg-surface-hover"
      >
        <Type className="h-3.5 w-3.5 text-fg-muted" />
        <span>Форматирование</span>
      </button>
      {onOpenRichEditor && (
        <button
          type="button"
          onClick={onOpenRichEditor}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-accent transition hover:bg-surface-hover"
        >
          <PenLine className="h-3.5 w-3.5" />
          <span>Rich Text Editor</span>
        </button>
      )}
      {allowPolls && isEmployee && (
        <button
          type="button"
          onClick={onOpenPoll}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition hover:bg-surface-hover"
        >
          <ChartBar className="h-3.5 w-3.5 text-fg-muted" />
          <span>Создать опрос</span>
        </button>
      )}
    </div>
  );
}
