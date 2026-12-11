import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  HelpCircle,
  Loader2,
  Mic,
  MicOff,
  Plus,
  Repeat,
  RotateCcw,
  Search,
  Send,
  Server,
  SlidersHorizontal,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import {
  formatRecurrenceSummary,
  getZonedParts,
  zonedPartsToUtcDate,
  type AiMeetingDraftHistoryItem,
  type AiMeetingDraftResponseDTO,
  type CalendarAvailabilityResponseDTO,
  type MeetingRecurrenceRule,
  type PublicUser,
  type SuggestedTimeSlotDTO,
} from "@lsm/shared";
import { api } from "../api";
import { isWebSpeechSupported } from "../lib/clientStt";
import { getAvatarGradient, getInitials } from "../lib/uiHelpers";
import { useModalA11y } from "../lib/useModalA11y";
import type { MeetingModalSubmitPayload } from "./MeetingModal";
import { BUSY_META, getDayWindowInTimezone } from "./SchedulingAssistant";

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

const INITIAL_EXAMPLES = [
  "Завтра в 15:00 на 45 минут — синк по релизу",
  "Найди свободный слот после среды на час по архитектуре",
  "Еженедельно в понедельник в 11:00 на 30 минут — планёрка",
];

const QUICK_REFINEMENTS = [
  "Найди другой свободный слот",
  "Найди слот после среды",
  "Сделай на 30 минут",
  "Сделай еженедельной",
];

const DURATION_OPTIONS = [15, 30, 45, 60, 90, 120];

const RU_MONTH_SHORT = [
  "",
  "янв",
  "фев",
  "мар",
  "апр",
  "мая",
  "июн",
  "июл",
  "авг",
  "сен",
  "окт",
  "ноя",
  "дек",
];
const RU_DOW_SHORT = ["", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, "0");
}

function getBrowserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function parseZonedDateTime(dateStr: string, timeStr: string, timeZone: string): Date | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  const tm = /^(\d{2}):(\d{2})/.exec(timeStr);
  if (!dm || !tm) return null;
  const d = zonedPartsToUtcDate(
    {
      year: Number(dm[1]),
      month: Number(dm[2]),
      day: Number(dm[3]),
      hour: Number(tm[1]),
      minute: Number(tm[2]),
      second: 0,
    },
    timeZone,
  );
  return Number.isFinite(d.getTime()) ? d : null;
}

function formatZonedDateStr(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  return `${String(p.year).padStart(4, "0")}-${pad2(p.month)}-${pad2(p.day)}`;
}

function formatZonedHM(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "--:--";
  const p = getZonedParts(d, timeZone);
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
}

function formatShortHumanDate(dateStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return dateStr;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dowRaw = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  const isoDow = dowRaw === 0 ? 7 : dowRaw;
  return `${RU_DOW_SHORT[isoDow]}, ${d} ${RU_MONTH_SHORT[mo] ?? ""}`.trim();
}

function formatDurationShort(mins: number): string {
  if (mins < 60) return `${mins} м`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h} ч` : `${h} ч ${m} м`;
}

interface ConversationTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  changes?: string[];
  unresolved?: string[];
}

export interface AiMeetingFullFormDraft {
  startDate: Date;
  durationMinutes: number;
  participantIds: string[];
  externalAttendeeEmails: string[];
  title?: string;
  description?: string;
  recurrence?: MeetingRecurrenceRule | null;
  allowExternalGuests?: boolean;
}

export interface AiMeetingModalProps {
  open: boolean;
  onClose: () => void;
  token: string;
  users: PublicUser[];
  currentUserId: string;
  exchangeConnected?: boolean;
  defaultSyncToExchange?: boolean;
  busy?: boolean;
  onCreateMeeting: (payload: MeetingModalSubmitPayload) => Promise<void>;
  onOpenFullForm: (draft: AiMeetingFullFormDraft) => void;
}

export function AiMeetingModal({
  open,
  onClose,
  token,
  users,
  currentUserId,
  exchangeConnected = false,
  defaultSyncToExchange = true,
  busy = false,
  onCreateMeeting,
  onOpenFullForm,
}: AiMeetingModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);

  const timezone = useMemo(() => getBrowserTimezone(), []);
  const speechSupported = isWebSpeechSupported();

  // Prompt & voice state
  const [prompt, setPrompt] = useState("");
  const [interimVoice, setInterimVoice] = useState("");
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Conversation & AI response state
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [aiResult, setAiResult] = useState<AiMeetingDraftResponseDTO | null>(null);
  const [candidateSlots, setCandidateSlots] = useState<SuggestedTimeSlotDTO[]>([]);
  const [searchedDateRange, setSearchedDateRange] = useState<{
    fromDateStr: string;
    toDateStr: string;
  } | null>(null);

  // Editable draft state
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dateStr, setDateStr] = useState("");
  const [timeStr, setTimeStr] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [participantIds, setParticipantIds] = useState<string[]>([]);
  const [externalEmails, setExternalEmails] = useState<string[]>([]);
  const [matchedTags, setMatchedTags] = useState<string[]>([]);
  const [recurrence, setRecurrence] = useState<MeetingRecurrenceRule | null>(null);
  const [allowExternalGuests, setAllowExternalGuests] = useState(true);
  const [syncToExchange, setSyncToExchange] = useState(defaultSyncToExchange);

  // Live availability state
  const [availability, setAvailability] = useState<CalendarAvailabilityResponseDTO | null>(null);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const skipNextAvailFetchRef = useRef(false);

  // Manual attendee add popover
  const [addSearchOpen, setAddSearchOpen] = useState(false);
  const [addSearch, setAddSearch] = useState("");

  const hasDraft = Boolean(aiResult);
  const isBusy = busy || submitting;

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

  useModalA11y({
    open,
    onClose: () => {
      if (!isBusy) {
        stopListening();
        onClose();
      }
    },
    containerRef: dialogRef,
  });

  useEffect(() => {
    if (!open) {
      stopListening();
      return;
    }
    setSyncToExchange(defaultSyncToExchange);
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(id);
  }, [open, defaultSyncToExchange, stopListening]);

  useEffect(() => {
    return () => stopListening();
  }, [stopListening]);

  useEffect(() => {
    if (turns.length > 0) {
      threadEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [turns.length, generating]);

  const handleReset = useCallback(() => {
    stopListening();
    setPrompt("");
    setInterimVoice("");
    setError(null);
    setVoiceError(null);
    setTurns([]);
    setAiResult(null);
    setCandidateSlots([]);
    setSearchedDateRange(null);
    setTitle("");
    setDescription("");
    setDateStr("");
    setTimeStr("");
    setDurationMinutes(60);
    setParticipantIds([]);
    setExternalEmails([]);
    setMatchedTags([]);
    setRecurrence(null);
    setAllowExternalGuests(true);
    setAvailability(null);
    setAddSearchOpen(false);
    setAddSearch("");
    window.setTimeout(() => inputRef.current?.focus(), 30);
  }, [stopListening]);

  // Live availability re-check when user manually edits date/time/duration/attendees
  const participantIdsKey = participantIds.join(",");
  const externalEmailsKey = externalEmails.join(",");

  useEffect(() => {
    if (!open || !hasDraft || !dateStr || !timeStr) return;
    if (skipNextAvailFetchRef.current) {
      skipNextAvailFetchRef.current = false;
      return;
    }
    const dayWindow = getDayWindowInTimezone(dateStr, timezone);
    const proposedDt = parseZonedDateTime(dateStr, timeStr, timezone);
    if (!dayWindow || !proposedDt) return;

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setAvailabilityLoading(true);
      try {
        const res = await api.getCalendarAvailability(token, {
          from: dayWindow.from.toISOString(),
          to: dayWindow.to.toISOString(),
          userIds: participantIds,
          emails: externalEmails,
          includeOrganizer: true,
          durationMinutes: Math.max(5, Math.min(1440, Math.round(durationMinutes || 60))),
          slotStepMinutes: 30,
          timezone,
          proposedStartAt: proposedDt.toISOString(),
          forceRefresh: false,
        });
        if (!cancelled) {
          setAvailability(res);
          // If not in multi-day mode, keep slots synced to this day
          if (!searchedDateRange) {
            setCandidateSlots(res.suggestedSlots.slice(0, 8));
          }
        }
      } catch {
        // Keep previous availability on transient failure
      } finally {
        if (!cancelled) {
          setAvailabilityLoading(false);
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    open,
    hasDraft,
    token,
    dateStr,
    timeStr,
    durationMinutes,
    participantIdsKey,
    externalEmailsKey,
    timezone,
    searchedDateRange,
  ]);

  const toggleVoiceInput = useCallback(() => {
    setVoiceError(null);
    setError(null);
    if (listening) {
      stopListening();
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceError("Голосовой ввод недоступен в этом браузере — введите запрос текстом.");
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
          setVoiceError("Сервис распознавания речи недоступен. Введите запрос текстом.");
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

  const handleSubmitPrompt = useCallback(
    async (overrideText?: string) => {
      const text = (overrideText ?? `${prompt} ${interimVoice}`).trim();
      if (text.length < 2) {
        setError("Опишите встречу или правку (минимум 2 символа).");
        return;
      }
      if (listening) {
        stopListening();
      }
      setGenerating(true);
      setError(null);
      setVoiceError(null);

      const userTurn: ConversationTurn = {
        id: `u-${Date.now()}`,
        role: "user",
        text,
      };
      setTurns((prev) => [...prev, userTurn]);
      setPrompt("");
      setInterimVoice("");

      try {
        const historyPayload: AiMeetingDraftHistoryItem[] = turns.slice(-8).map((t) => ({
          role: t.role,
          text: t.text,
        }));

        const currentDraftPayload = hasDraft
          ? {
              title: title.trim() || undefined,
              description: description.trim(),
              dateStr: /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : undefined,
              timeStr: /^\d{2}:\d{2}$/.test(timeStr) ? timeStr : undefined,
              durationMinutes: Math.max(5, Math.min(1440, Math.round(durationMinutes || 60))),
              participantIds,
              externalAttendeeEmails: externalEmails,
              matchedTags,
              recurrence,
              allowExternalGuests,
            }
          : null;

        const res = await api.generateAiMeetingDraft(token, {
          prompt: text,
          timezone,
          referenceNowIso: new Date().toISOString(),
          preferFreeSlot: true,
          currentDraft: currentDraftPayload,
          history: historyPayload,
        });

        skipNextAvailFetchRef.current = true;
        setAiResult(res);
        setTitle(res.draft.title);
        setDescription(res.draft.description);
        setDateStr(res.draft.dateStr);
        setTimeStr(res.draft.timeStr);
        setDurationMinutes(res.draft.durationMinutes);
        setParticipantIds(res.draft.participantIds);
        setExternalEmails(res.draft.externalAttendeeEmails);
        setMatchedTags(res.draft.matchedTags);
        setRecurrence(res.draft.recurrence);
        setAllowExternalGuests(res.draft.allowExternalGuests);
        setAvailability(res.availability);
        setSearchedDateRange(res.searchedDateRange ?? null);
        setCandidateSlots(
          res.candidateSlots && res.candidateSlots.length > 0
            ? res.candidateSlots
            : (res.availability?.suggestedSlots.slice(0, 8) ?? []),
        );

        const assistantTurn: ConversationTurn = {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: res.reasoning,
          changes: res.changesSummary,
          unresolved: res.unresolvedMentions.length > 0 ? res.unresolvedMentions : undefined,
        };
        setTurns((prev) => [...prev, assistantTurn]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Не удалось обработать запрос";
        setError(msg);
        setPrompt(text);
        setTurns((prev) => prev.filter((t) => t.id !== userTurn.id));
      } finally {
        setGenerating(false);
        window.setTimeout(() => inputRef.current?.focus(), 40);
      }
    },
    [
      allowExternalGuests,
      dateStr,
      description,
      durationMinutes,
      externalEmails,
      hasDraft,
      interimVoice,
      listening,
      matchedTags,
      participantIds,
      prompt,
      recurrence,
      stopListening,
      timeStr,
      timezone,
      title,
      token,
      turns,
    ],
  );

  const handleApplyCandidateSlot = useCallback(
    (slot: SuggestedTimeSlotDTO) => {
      const start = new Date(slot.startAt);
      if (!Number.isFinite(start.getTime())) return;
      setDateStr(formatZonedDateStr(start, timezone));
      setTimeStr(formatZonedHM(slot.startAt, timezone));
    },
    [timezone],
  );

  const handleCreateDirect = useCallback(async () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("Укажите название встречи.");
      return;
    }
    const dt = parseZonedDateTime(dateStr, timeStr, timezone);
    if (!dt) {
      setError("Укажите корректную дату и время встречи.");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const payload: MeetingModalSubmitPayload = {
        title: trimmedTitle,
        description: description.trim() ? description.trim() : null,
        scheduledAt: dt.toISOString(),
        durationMinutes: Math.max(5, Math.min(1440, Math.round(durationMinutes || 60))),
        timezone,
        recurrence,
        participantIds,
        externalAttendeeEmails: externalEmails,
        allowExternalGuests,
        lobbyEnabled: false,
        recordingMode: "audio_video",
        recordingLayout: "smart",
        recordingAccess: "participants",
        recordingAccessUserIds: [],
        transcriptAccess: "participants",
        transcriptAccessUserIds: [],
        ...(exchangeConnected ? { syncToExchange } : {}),
      };
      await onCreateMeeting(payload);
      handleReset();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать встречу");
    } finally {
      setSubmitting(false);
    }
  }, [
    allowExternalGuests,
    dateStr,
    description,
    durationMinutes,
    exchangeConnected,
    externalEmails,
    handleReset,
    onClose,
    onCreateMeeting,
    participantIds,
    recurrence,
    syncToExchange,
    timeStr,
    timezone,
    title,
  ]);

  const handleSwitchToFullForm = useCallback(() => {
    const dt = parseZonedDateTime(dateStr, timeStr, timezone) ?? new Date();
    const draft: AiMeetingFullFormDraft = {
      startDate: dt,
      durationMinutes: Math.max(5, Math.min(1440, Math.round(durationMinutes || 60))),
      participantIds,
      externalAttendeeEmails: externalEmails,
      title: title.trim() || undefined,
      description: description.trim() || undefined,
      recurrence,
      allowExternalGuests,
    };
    stopListening();
    onClose();
    onOpenFullForm(draft);
  }, [
    allowExternalGuests,
    dateStr,
    description,
    durationMinutes,
    externalEmails,
    onClose,
    onOpenFullForm,
    participantIds,
    recurrence,
    stopListening,
    timeStr,
    timezone,
    title,
  ]);

  const userById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const participantSet = useMemo(() => new Set(participantIds), [participantIds]);

  const addableColleagues = useMemo(() => {
    const q = addSearch.trim().toLowerCase();
    return users
      .filter((u) => u.id !== currentUserId && !participantSet.has(u.id))
      .filter(
        (u) =>
          !q ||
          u.displayName.toLowerCase().includes(q) ||
          (u.email?.toLowerCase().includes(q) ?? false) ||
          (u.tags?.some((t) => t.toLowerCase().includes(q)) ?? false),
      )
      .slice(0, 30);
  }, [users, currentUserId, participantSet, addSearch]);

  const attendeeStatusByUserId = useMemo(() => {
    const map = new Map<string, (typeof BUSY_META)[keyof typeof BUSY_META]>();
    for (const att of availability?.attendees ?? []) {
      if (att.userId) {
        map.set(att.userId, BUSY_META[att.selectedSlotStatus]);
      }
    }
    return map;
  }, [availability]);

  const attendeeStatusByEmail = useMemo(() => {
    const map = new Map<string, (typeof BUSY_META)[keyof typeof BUSY_META]>();
    for (const att of availability?.attendees ?? []) {
      if (att.email) {
        map.set(att.email.toLowerCase(), BUSY_META[att.selectedSlotStatus]);
      }
    }
    return map;
  }, [availability]);

  const summary = availability?.proposedSummary ?? null;
  const isMultiDayCandidates = useMemo(() => {
    if (candidateSlots.length <= 1) return false;
    const days = new Set(candidateSlots.map((s) => formatZonedDateStr(new Date(s.startAt), timezone)));
    return days.size > 1 || Boolean(searchedDateRange);
  }, [candidateSlots, searchedDateRange, timezone]);

  const displayValue = interimVoice
    ? `${prompt}${prompt && !prompt.endsWith(" ") ? " " : ""}${interimVoice}`
    : prompt;

  if (!open) return null;

  const organizerUser = userById.get(currentUserId);
  const organizerStatus = attendeeStatusByUserId.get(currentUserId);
  const selectedStartIso = parseZonedDateTime(dateStr, timeStr, timezone)?.toISOString() ?? null;

  return (
    <div
      data-testid="ai-meeting-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Создать встречу с ИИ"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) {
          stopListening();
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5 backdrop-blur-[2px]"
    >
      <div
        ref={dialogRef}
        className={`animate-lsm-pop flex max-h-[92vh] w-full flex-col overflow-hidden rounded-2xl border border-[var(--lsm-border-strong)] bg-[var(--lsm-surface)] text-[var(--lsm-text)] shadow-2xl transition-[max-width] duration-200 ${
          hasDraft ? "max-w-4xl" : "max-w-xl"
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--lsm-border)] bg-[var(--lsm-surface-elevated)] px-5 py-3.5 shrink-0">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--lsm-border-strong)] bg-[var(--lsm-bg)] text-[var(--lsm-accent)]">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-[15px] font-semibold leading-tight text-[var(--lsm-text)]">
                Создать встречу с ИИ
              </h2>
              <p className="mt-0.5 text-xs leading-snug text-[var(--lsm-text-muted)]">
                {hasDraft
                  ? "Уточняйте участников, дату или слот правками — и создайте встречу в один клик"
                  : "Опишите встречу текстом или голосом — проверим занятость и подберём слот"}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {hasDraft && (
              <button
                type="button"
                data-testid="ai-meeting-modal-reset-btn"
                disabled={generating || isBusy}
                onClick={handleReset}
                title="Начать новый черновик"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--lsm-border)] bg-[var(--lsm-surface)] px-2.5 text-xs font-medium text-[var(--lsm-text-secondary)] hover:bg-[var(--lsm-surface-hover)] hover:text-[var(--lsm-text)] disabled:opacity-50 transition"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Заново</span>
              </button>
            )}
            <button
              type="button"
              data-testid="ai-meeting-modal-close-btn"
              disabled={isBusy}
              onClick={() => {
                stopListening();
                onClose();
              }}
              aria-label="Закрыть"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--lsm-text-muted)] hover:bg-[var(--lsm-surface-hover)] hover:text-[var(--lsm-text)] transition"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        {!hasDraft ? (
          /* Initial focused prompt view */
          <div className="lsm-scroll flex-1 overflow-y-auto p-5 space-y-4">
            <div className="rounded-xl border border-[var(--lsm-border-strong)] bg-[var(--lsm-bg)] p-3 focus-within:border-[var(--lsm-accent)] transition">
              <textarea
                ref={inputRef}
                rows={3}
                data-testid="ai-meeting-prompt-input"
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
                    void handleSubmitPrompt();
                  }
                }}
                placeholder="Например: Завтра в 15:00 с Дмитрием и Еленой на 45 минут — синк по релизу. Или: Найди свободный слот после среды на час по архитектуре"
                className="w-full resize-none bg-transparent text-sm leading-relaxed text-[var(--lsm-text)] placeholder:text-[var(--lsm-text-dim)] focus:outline-none disabled:opacity-60"
              />

              <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--lsm-border)] pt-2.5">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="ai-meeting-mic-btn"
                    disabled={generating}
                    onClick={toggleVoiceInput}
                    title={
                      !speechSupported
                        ? "Браузерный голосовой ввод недоступен"
                        : listening
                          ? "Остановить диктовку"
                          : "Надиктовать голосом"
                    }
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
                      listening
                        ? "border-rose-500/40 bg-rose-500/15 text-rose-400"
                        : "border-[var(--lsm-border)] bg-[var(--lsm-surface)] text-[var(--lsm-text-secondary)] hover:bg-[var(--lsm-surface-hover)] hover:text-[var(--lsm-text)]"
                    }`}
                  >
                    {listening ? (
                      <>
                        <MicOff className="h-3.5 w-3.5" />
                        <span>Стоп</span>
                      </>
                    ) : (
                      <>
                        <Mic className="h-3.5 w-3.5" />
                        <span>Голосом</span>
                      </>
                    )}
                  </button>
                  <span className="hidden sm:inline text-[11px] text-[var(--lsm-text-dim)]">
                    Enter — отправить · Shift+Enter — перенос
                  </span>
                </div>

                <button
                  type="button"
                  data-testid="ai-meeting-submit-prompt-btn"
                  disabled={generating || displayValue.trim().length < 2}
                  onClick={() => void handleSubmitPrompt()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--lsm-accent)] px-3.5 text-xs font-semibold text-white hover:bg-[var(--lsm-accent-hover)] disabled:opacity-50 transition"
                >
                  {generating ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Подбираю...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Собрать черновик</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {listening && (
              <div
                data-testid="ai-meeting-listening-indicator"
                className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
              >
                <span className="inline-flex items-center gap-2">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
                  Слушаю… продиктуйте тему, участников и желаемое время
                </span>
                <button
                  type="button"
                  onClick={() => void handleSubmitPrompt()}
                  className="rounded-md bg-rose-500 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-600 transition"
                >
                  Готово
                </button>
              </div>
            )}

            {(error || voiceError) && (
              <div
                data-testid="ai-meeting-error"
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
              >
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{error || voiceError}</span>
              </div>
            )}

            <div className="space-y-2">
              <div className="text-[11px] font-medium text-[var(--lsm-text-muted)]">
                Быстрые примеры:
              </div>
              <div className="flex flex-col gap-1.5">
                {INITIAL_EXAMPLES.map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    disabled={generating}
                    onClick={() => void handleSubmitPrompt(sample)}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--lsm-border)] bg-[var(--lsm-surface-elevated)] px-3 py-2 text-left text-xs text-[var(--lsm-text-secondary)] hover:border-[var(--lsm-border-strong)] hover:bg-[var(--lsm-surface-hover)] hover:text-[var(--lsm-text)] transition"
                  >
                    <span className="truncate">{sample}</span>
                    <Send className="h-3 w-3 shrink-0 text-[var(--lsm-text-dim)]" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          /* Two-column interactive refinement + editable live draft (single smooth scroll on mobile, dual scroll on desktop) */
          <div className="lsm-scroll grid flex-1 min-h-0 grid-cols-1 divide-y divide-[var(--lsm-border)] overflow-y-auto lg:grid-cols-[336px_minmax(0,1fr)] lg:divide-x lg:divide-y-0 lg:overflow-hidden">
            {/* Left Column: Prompt & Refinement Thread */}
            <div className="flex flex-col bg-[var(--lsm-surface-subtle)] lg:min-h-0">
              <div className="flex items-center justify-between border-b border-[var(--lsm-border)] px-4 py-2.5 shrink-0">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--lsm-text-muted)]">
                  Диалог и правки
                </span>
                <span className="text-[10px] text-[var(--lsm-text-dim)] tabular-nums">
                  {turns.filter((t) => t.role === "user").length} зап.
                </span>
              </div>

              <div
                data-testid="ai-meeting-turns"
                className="lsm-scroll max-h-48 overflow-y-auto px-3.5 py-3 space-y-2.5 lg:max-h-none lg:flex-1"
              >
                {turns.map((turn) => (
                  <div
                    key={turn.id}
                    className={
                      turn.role === "user" ? "flex justify-end" : "flex justify-start"
                    }
                  >
                    {turn.role === "user" ? (
                      <div className="max-w-[90%] rounded-xl border border-[var(--lsm-bubble-out-border)] bg-[var(--lsm-bubble-out)] px-3 py-2 text-xs leading-relaxed text-[var(--lsm-bubble-out-text)]">
                        {turn.text}
                      </div>
                    ) : (
                      <div className="max-w-[95%] rounded-xl border border-[var(--lsm-border)] bg-[var(--lsm-surface)] px-3 py-2 text-xs leading-relaxed text-[var(--lsm-text-secondary)] space-y-1.5">
                        <div className="flex items-start gap-1.5">
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                          <span>{turn.text}</span>
                        </div>
                        {turn.changes && turn.changes.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {turn.changes.map((ch, idx) => (
                              <span
                                key={idx}
                                className="rounded-md border border-[var(--lsm-border)] bg-[var(--lsm-surface-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--lsm-text-muted)]"
                              >
                                {ch}
                              </span>
                            ))}
                          </div>
                        )}
                        {turn.unresolved && turn.unresolved.length > 0 && (
                          <div className="text-[11px] text-amber-400">
                            Не найдены в каталоге: {turn.unresolved.join(", ")}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}

                {generating && (
                  <div className="flex items-center gap-2 rounded-xl border border-[var(--lsm-border)] bg-[var(--lsm-surface)] px-3 py-2 text-xs text-[var(--lsm-text-muted)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--lsm-accent)]" />
                    <span>Обновляю черновик и проверяю слоты...</span>
                  </div>
                )}
                <div ref={threadEndRef} />
              </div>

              {/* Quick refinement chips + Follow-up input */}
              <div className="border-t border-[var(--lsm-border)] bg-[var(--lsm-surface)] p-3 space-y-2 shrink-0">
                <div className="flex flex-wrap gap-1">
                  {QUICK_REFINEMENTS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      disabled={generating || isBusy}
                      onClick={() => void handleSubmitPrompt(chip)}
                      className="rounded-md border border-[var(--lsm-border)] bg-[var(--lsm-surface-elevated)] px-2 py-0.5 text-[10px] font-medium text-[var(--lsm-text-muted)] hover:border-[var(--lsm-border-strong)] hover:text-[var(--lsm-text)] disabled:opacity-50 transition"
                    >
                      {chip}
                    </button>
                  ))}
                </div>

                <div className="flex items-end gap-1.5 rounded-xl border border-[var(--lsm-border-strong)] bg-[var(--lsm-bg)] px-2.5 py-2 focus-within:border-[var(--lsm-accent)] transition">
                  <textarea
                    ref={inputRef}
                    rows={2}
                    data-testid="ai-meeting-refinement-input"
                    value={displayValue}
                    disabled={generating || isBusy}
                    onChange={(e) => {
                      setInterimVoice("");
                      setPrompt(e.target.value);
                      if (error) setError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleSubmitPrompt();
                      }
                    }}
                    placeholder="Попросите правку: «добавь ещё Елену и найди слот после среды»..."
                    className="max-h-24 flex-1 resize-none bg-transparent text-xs leading-relaxed text-[var(--lsm-text)] placeholder:text-[var(--lsm-text-dim)] focus:outline-none disabled:opacity-60"
                  />
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      data-testid="ai-meeting-mic-btn"
                      disabled={generating || isBusy}
                      onClick={toggleVoiceInput}
                      title={listening ? "Остановить диктовку" : "Надиктовать правку голосом"}
                      className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
                        listening
                          ? "bg-rose-500/20 text-rose-400"
                          : "text-[var(--lsm-text-muted)] hover:bg-[var(--lsm-surface-hover)] hover:text-[var(--lsm-text)]"
                      }`}
                    >
                      {listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                    </button>
                    <button
                      type="button"
                      data-testid="ai-meeting-send-refinement-btn"
                      disabled={generating || isBusy || displayValue.trim().length < 2}
                      onClick={() => void handleSubmitPrompt()}
                      aria-label="Применить правку"
                      className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--lsm-accent)] text-white hover:bg-[var(--lsm-accent-hover)] disabled:opacity-45 transition"
                    >
                      {generating ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Right Column: Editable Live Meeting Draft */}
            <div className="lsm-scroll flex-1 p-4 sm:p-5 space-y-4 lg:overflow-y-auto">
              {(error || voiceError) && (
                <div
                  data-testid="ai-meeting-error"
                  role="alert"
                  className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{error || voiceError}</span>
                </div>
              )}

              {/* Title & Agenda */}
              <div className="space-y-2.5">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--lsm-text-muted)]">
                    Название встречи
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    data-testid="ai-meeting-title-input"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Название встречи"
                    className="h-9 w-full rounded-lg border border-[var(--lsm-border-strong)] bg-[var(--lsm-bg)] px-3 text-sm font-medium text-[var(--lsm-text)] placeholder:text-[var(--lsm-text-dim)] focus:border-[var(--lsm-accent)] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--lsm-text-muted)]">
                    Повестка / описание
                  </label>
                  <textarea
                    rows={2}
                    maxLength={2000}
                    data-testid="ai-meeting-description-input"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Краткая повестка встречи..."
                    className="w-full resize-none rounded-lg border border-[var(--lsm-border-strong)] bg-[var(--lsm-bg)] px-3 py-2 text-xs leading-relaxed text-[var(--lsm-text)] placeholder:text-[var(--lsm-text-dim)] focus:border-[var(--lsm-accent)] focus:outline-none"
                  />
                </div>
              </div>

              {/* Date, Time, Duration & Recurrence */}
              <div className="rounded-xl border border-[var(--lsm-border)] bg-[var(--lsm-surface-elevated)] p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--lsm-text-muted)]">
                    <CalendarClock className="h-3.5 w-3.5 text-[var(--lsm-accent)]" />
                    Дата и время ({timezone})
                  </span>
                  {recurrence && recurrence.frequency !== "none" && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-[var(--lsm-accent)]/30 bg-[var(--lsm-accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--lsm-accent)]">
                      <Repeat className="h-3 w-3" />
                      <span>{formatRecurrenceSummary(recurrence, selectedStartIso)}</span>
                      <button
                        type="button"
                        onClick={() => setRecurrence(null)}
                        aria-label="Убрать повторение"
                        className="ml-0.5 rounded hover:bg-black/10 p-0.5"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 flex items-center gap-1 text-[10px] text-[var(--lsm-text-muted)]">
                      <Calendar className="h-3 w-3" />
                      Дата
                    </label>
                    <input
                      type="date"
                      data-testid="ai-meeting-date-input"
                      value={dateStr}
                      onChange={(e) => {
                        setSearchedDateRange(null);
                        setDateStr(e.target.value);
                      }}
                      className="h-8 w-full rounded-lg border border-[var(--lsm-border-strong)] bg-[var(--lsm-bg)] px-2.5 text-xs font-medium text-[var(--lsm-text)] tabular-nums focus:border-[var(--lsm-accent)] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 flex items-center gap-1 text-[10px] text-[var(--lsm-text-muted)]">
                      <Clock className="h-3 w-3" />
                      Начало
                    </label>
                    <input
                      type="time"
                      data-testid="ai-meeting-time-input"
                      value={timeStr}
                      onChange={(e) => setTimeStr(e.target.value)}
                      className="h-8 w-full rounded-lg border border-[var(--lsm-border-strong)] bg-[var(--lsm-bg)] px-2.5 text-xs font-medium text-[var(--lsm-text)] tabular-nums focus:border-[var(--lsm-accent)] focus:outline-none"
                    />
                  </div>

                  <div className="col-span-2 sm:col-span-1">
                    <label className="mb-1 block text-[10px] text-[var(--lsm-text-muted)]">
                      Длительность
                    </label>
                    <select
                      data-testid="ai-meeting-duration-select"
                      value={DURATION_OPTIONS.includes(durationMinutes) ? durationMinutes : "custom"}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v >= 5) setDurationMinutes(v);
                      }}
                      className="h-8 w-full rounded-lg text-xs font-medium tabular-nums"
                    >
                      {DURATION_OPTIONS.map((m) => (
                        <option key={m} value={m}>
                          {formatDurationShort(m)}
                        </option>
                      ))}
                      {!DURATION_OPTIONS.includes(durationMinutes) && (
                        <option value="custom">{durationMinutes} мин</option>
                      )}
                    </select>
                  </div>
                </div>

                {/* Live Availability Banner */}
                {summary && (
                  <div
                    data-testid="ai-meeting-availability-banner"
                    className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                      summary.conflictCount > 0
                        ? "border-rose-500/35 bg-rose-500/10 text-rose-400"
                        : summary.tentativeCount > 0
                          ? "border-amber-500/35 bg-amber-500/10 text-amber-400"
                          : "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-1.5 font-medium">
                      {availabilityLoading ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      ) : summary.conflictCount > 0 ? (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      ) : summary.tentativeCount > 0 ? (
                        <HelpCircle className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span className="truncate">
                        {summary.conflictCount > 0
                          ? `Конфликт у ${summary.conflictCount} из ${summary.totalCount}`
                          : summary.tentativeCount > 0
                            ? `Под вопросом у ${summary.tentativeCount} из ${summary.totalCount}`
                            : summary.totalCount <= 1
                              ? "Слот свободен в вашем календаре"
                              : `Все участники свободны (${summary.freeCount}/${summary.totalCount})`}
                      </span>
                    </div>
                    {availability?.ewsUsed && (
                      <span className="shrink-0 text-[10px] opacity-80">LSM + Exchange</span>
                    )}
                  </div>
                )}

                {/* Candidate Free Slots (single-day or multi-day) */}
                {candidateSlots.length > 0 && (
                  <div className="space-y-1.5 pt-0.5">
                    <div className="flex items-center justify-between text-[11px] text-[var(--lsm-text-muted)]">
                      <span>
                        {searchedDateRange
                          ? `Свободные окна (${formatShortHumanDate(searchedDateRange.fromDateStr)} – ${formatShortHumanDate(searchedDateRange.toDateStr)})`
                          : "Подходящие окна"}
                      </span>
                      <span className="text-[10px] text-[var(--lsm-text-dim)]">
                        Нажмите для выбора
                      </span>
                    </div>
                    <div
                      data-testid="ai-meeting-candidate-slots"
                      className="flex flex-wrap gap-1.5"
                    >
                      {candidateSlots.slice(0, 8).map((slot) => {
                        const slotDate = formatZonedDateStr(new Date(slot.startAt), timezone);
                        const startHM = formatZonedHM(slot.startAt, timezone);
                        const endHM = formatZonedHM(slot.endAt, timezone);
                        const isSelected = slotDate === dateStr && startHM === timeStr;
                        return (
                          <button
                            key={slot.startAt}
                            type="button"
                            data-testid={`ai-slot-${slotDate}-${startHM}`}
                            onClick={() => handleApplyCandidateSlot(slot)}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium tabular-nums transition ${
                              isSelected
                                ? "border-[var(--lsm-accent)] bg-[var(--lsm-accent)] text-white"
                                : slot.allFree
                                  ? "border-[var(--lsm-border-strong)] bg-[var(--lsm-surface)] text-[var(--lsm-text)] hover:border-emerald-500/50 hover:bg-emerald-500/10"
                                  : "border-[var(--lsm-border)] bg-[var(--lsm-surface)] text-[var(--lsm-text-muted)] hover:bg-[var(--lsm-surface-hover)]"
                            }`}
                          >
                            {isMultiDayCandidates && (
                              <span className={isSelected ? "opacity-90" : "text-[var(--lsm-text-muted)]"}>
                                {formatShortHumanDate(slotDate)}
                              </span>
                            )}
                            <span>
                              {startHM}–{endHM}
                            </span>
                            <span
                              className={`text-[10px] ${
                                isSelected
                                  ? "text-white/85"
                                  : slot.allFree
                                    ? "text-emerald-400"
                                    : "text-amber-400"
                              }`}
                            >
                              {slot.availableCount}/{slot.totalCount}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Participants */}
              <div className="rounded-xl border border-[var(--lsm-border)] bg-[var(--lsm-surface-elevated)] p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--lsm-text-muted)]">
                    <Users className="h-3.5 w-3.5 text-[var(--lsm-accent)]" />
                    Участники ({1 + participantIds.length + externalEmails.length})
                  </span>
                  <button
                    type="button"
                    data-testid="ai-meeting-add-participant-toggle"
                    onClick={() => setAddSearchOpen((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--lsm-border)] bg-[var(--lsm-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--lsm-text-secondary)] hover:bg-[var(--lsm-surface-hover)] hover:text-[var(--lsm-text)] transition"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Добавить</span>
                  </button>
                </div>

                {addSearchOpen && (
                  <div className="rounded-lg border border-[var(--lsm-border-strong)] bg-[var(--lsm-surface)] p-2 space-y-1.5">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--lsm-text-dim)]" />
                      <input
                        type="text"
                        data-testid="ai-meeting-add-participant-search"
                        value={addSearch}
                        onChange={(e) => setAddSearch(e.target.value)}
                        placeholder="Поиск сотрудника по имени или тегу..."
                        className="h-8 w-full rounded-md border border-[var(--lsm-border)] bg-[var(--lsm-bg)] pl-8 pr-2.5 text-xs text-[var(--lsm-text)] placeholder:text-[var(--lsm-text-dim)] focus:border-[var(--lsm-accent)] focus:outline-none"
                      />
                    </div>
                    <div className="lsm-scroll max-h-32 overflow-y-auto space-y-0.5">
                      {addableColleagues.length === 0 ? (
                        <div className="py-2 text-center text-[11px] text-[var(--lsm-text-dim)]">
                          Никого не найдено
                        </div>
                      ) : (
                        addableColleagues.map((u) => (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() => {
                              setParticipantIds((prev) => [...prev, u.id]);
                              setAddSearch("");
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs text-[var(--lsm-text)] hover:bg-[var(--lsm-surface-hover)] transition"
                          >
                            <span className="truncate">{u.displayName}</span>
                            <Plus className="h-3.5 w-3.5 shrink-0 text-[var(--lsm-accent)]" />
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}

                <div data-testid="ai-meeting-participants-list" className="space-y-1.5">
                  {/* Organizer row */}
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--lsm-border)] bg-[var(--lsm-surface)] px-2.5 py-1.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <div
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(
                          organizerUser?.displayName ?? "Вы",
                        )}`}
                      >
                        {getInitials(organizerUser?.displayName ?? "Вы")}
                      </div>
                      <span className="truncate text-xs font-medium text-[var(--lsm-text)]">
                        {organizerUser?.displayName ?? "Вы"}
                      </span>
                      <span className="rounded bg-[var(--lsm-accent-soft)] px-1.5 py-0.5 text-[9px] font-semibold text-[var(--lsm-accent)]">
                        Вы
                      </span>
                    </div>
                    {organizerStatus && (
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${organizerStatus.badgeClass}`}
                      >
                        {organizerStatus.shortLabel}
                      </span>
                    )}
                  </div>

                  {/* Added internal participants */}
                  {participantIds.map((uid) => {
                    const u = userById.get(uid);
                    if (!u) return null;
                    const st = attendeeStatusByUserId.get(uid);
                    return (
                      <div
                        key={uid}
                        data-testid={`ai-meeting-participant-${uid}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--lsm-border)] bg-[var(--lsm-surface)] px-2.5 py-1.5"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <div
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(
                              u.displayName,
                            )}`}
                          >
                            {getInitials(u.displayName)}
                          </div>
                          <span className="truncate text-xs font-medium text-[var(--lsm-text)]">
                            {u.displayName}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {st && (
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${st.badgeClass}`}
                            >
                              {st.shortLabel}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setParticipantIds((prev) => prev.filter((id) => id !== uid))
                            }
                            aria-label={`Убрать ${u.displayName}`}
                            className="rounded p-0.5 text-[var(--lsm-text-dim)] hover:bg-[var(--lsm-surface-hover)] hover:text-rose-400 transition"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {/* External email attendees */}
                  {externalEmails.map((email) => {
                    const st = attendeeStatusByEmail.get(email.toLowerCase());
                    return (
                      <div
                        key={email}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--lsm-border)] bg-[var(--lsm-surface)] px-2.5 py-1.5"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-xs text-[var(--lsm-text)]">{email}</span>
                          <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-400">
                            Outlook
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {st && (
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${st.badgeClass}`}
                            >
                              {st.shortLabel}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setExternalEmails((prev) =>
                                prev.filter((e) => e.toLowerCase() !== email.toLowerCase()),
                              )
                            }
                            aria-label={`Убрать ${email}`}
                            className="rounded p-0.5 text-[var(--lsm-text-dim)] hover:bg-[var(--lsm-surface-hover)] hover:text-rose-400 transition"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Exchange sync option */}
              {exchangeConnected && (
                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--lsm-border)] bg-[var(--lsm-surface-elevated)] px-3 py-2.5 text-xs">
                  <div className="flex items-center gap-2">
                    <Server className="h-4 w-4 shrink-0 text-cyan-400" />
                    <span className="font-medium text-[var(--lsm-text)]">
                      Отправить приглашение в Exchange / Outlook
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={syncToExchange}
                    onChange={(e) => setSyncToExchange(e.target.checked)}
                    className="h-4 w-4 rounded"
                  />
                </label>
              )}
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--lsm-border)] bg-[var(--lsm-surface-elevated)] px-5 py-3 shrink-0">
          <div>
            {hasDraft && (
              <button
                type="button"
                data-testid="ai-meeting-open-full-form-btn"
                disabled={isBusy || generating}
                onClick={handleSwitchToFullForm}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--lsm-border-strong)] bg-[var(--lsm-surface)] px-3 text-xs font-medium text-[var(--lsm-text-secondary)] hover:bg-[var(--lsm-surface-hover)] hover:text-[var(--lsm-text)] disabled:opacity-50 transition"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Полная форма…</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                stopListening();
                onClose();
              }}
              className="h-8 rounded-lg border border-[var(--lsm-border-strong)] bg-[var(--lsm-surface)] px-3.5 text-xs font-medium text-[var(--lsm-text-secondary)] hover:bg-[var(--lsm-surface-hover)] hover:text-[var(--lsm-text)] transition"
            >
              Отмена
            </button>
            {hasDraft && (
              <button
                type="button"
                data-testid="ai-meeting-modal-create-btn"
                disabled={isBusy || generating || !title.trim() || !dateStr || !timeStr}
                onClick={() => void handleCreateDirect()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--lsm-accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--lsm-accent-hover)] disabled:opacity-50 transition"
              >
                {isBusy ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Создание...</span>
                  </>
                ) : (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    <span>Создать встречу</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
