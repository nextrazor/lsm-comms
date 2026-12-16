import {
  type AiMeetingDraftHistoryItem,
  type AiMeetingDraftResponseDTO,
  type CalendarAvailabilityResponseDTO,
  formatRecurrenceSummary,
  type MeetingRecurrenceRule,
  type PublicUser,
  type SuggestedTimeSlotDTO,
} from "@lsm/shared/client";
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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { isWebSpeechSupported } from "../lib/clientStt";
import {
  formatZonedDateStr,
  formatZonedHM,
  getBrowserTimezone,
  getDayWindowInTimezone,
  parseDateInTimezone,
} from "../lib/dateTime";
import { createEnterSubmitKeyDown, useTextareaEnterSubmit } from "../lib/mobileInput";
import { getAvatarGradient, getInitials } from "../lib/uiHelpers";
import type { MeetingModalSubmitPayload } from "./MeetingModal";
import { BUSY_META } from "./SchedulingAssistant";
import { Modal } from "./ui/Primitives";

interface BrowserSpeechRec {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult:
    | ((ev: {
        resultIndex: number;
        results: { length: number; [i: number]: { isFinal: boolean; 0: { transcript: string } } };
      }) => void)
    | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}
const getSpeechCtor = (): (new () => BrowserSpeechRec) | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRec;
    webkitSpeechRecognition?: new () => BrowserSpeechRec;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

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

function formatShortHumanDate(dateStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return dateStr;
  const dow = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return `${RU_DOW_SHORT[dow === 0 ? 7 : dow]}, ${Number(m[3])} ${RU_MONTH_SHORT[Number(m[2])] ?? ""}`.trim();
}
const formatDurationShort = (m: number) =>
  m < 60
    ? `${m} м`
    : m % 60 === 0
      ? `${Math.floor(m / 60)} ч`
      : `${Math.floor(m / 60)} ч ${m % 60} м`;

interface ConversationTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  changes?: string[];
  unresolved?: string[];
}

interface AiMeetingFullFormDraft {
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
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<BrowserSpeechRec | null>(null);
  const skipNextAvailFetchRef = useRef(false);
  const timezone = useMemo(() => getBrowserTimezone(), []);
  const speechSupported = isWebSpeechSupported();

  const [prompt, setPrompt] = useState("");
  const [interimVoice, setInterimVoice] = useState("");
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [aiResult, setAiResult] = useState<AiMeetingDraftResponseDTO | null>(null);
  const [candidateSlots, setCandidateSlots] = useState<SuggestedTimeSlotDTO[]>([]);
  const [searchedDateRange, setSearchedDateRange] = useState<{
    fromDateStr: string;
    toDateStr: string;
  } | null>(null);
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
  const [availability, setAvailability] = useState<CalendarAvailabilityResponseDTO | null>(null);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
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
      } catch {}
    }
    setListening(false);
    setInterimVoice("");
  }, []);

  useEffect(() => {
    if (!open) {
      stopListening();
      return;
    }
    setSyncToExchange(defaultSyncToExchange);
    const id = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(id);
  }, [open, defaultSyncToExchange, stopListening]);
  useEffect(() => () => stopListening(), [stopListening]);
  useEffect(() => {
    if (turns.length > 0 || generating)
      threadEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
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

  const pKey = JSON.stringify(participantIds);
  const eKey = JSON.stringify(externalEmails);
  useEffect(() => {
    if (!open || !hasDraft || !dateStr || !timeStr) return;
    if (skipNextAvailFetchRef.current) {
      skipNextAvailFetchRef.current = false;
      return;
    }
    const dayWin = getDayWindowInTimezone(dateStr, timezone);
    const dt = parseDateInTimezone(dateStr, timeStr, timezone);
    if (!dayWin || !dt) return;
    const stableUserIds = JSON.parse(pKey) as string[];
    const stableEmails = JSON.parse(eKey) as string[];
    let cancelled = false;
    const t = window.setTimeout(async () => {
      setAvailabilityLoading(true);
      try {
        const res = await api.getCalendarAvailability(token, {
          from: dayWin.from.toISOString(),
          to: dayWin.to.toISOString(),
          userIds: stableUserIds,
          emails: stableEmails,
          includeOrganizer: true,
          durationMinutes: Math.max(5, Math.min(1440, Math.round(durationMinutes || 60))),
          slotStepMinutes: 30,
          timezone,
          proposedStartAt: dt.toISOString(),
          forceRefresh: false,
        });
        if (!cancelled) {
          setAvailability(res);
          if (!searchedDateRange) setCandidateSlots(res.suggestedSlots.slice(0, 8));
        }
      } catch {
      } finally {
        if (!cancelled) setAvailabilityLoading(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [
    open,
    hasDraft,
    token,
    dateStr,
    timeStr,
    durationMinutes,
    pKey,
    eKey,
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
    const Ctor = getSpeechCtor();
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
        let fin = "";
        let int = "";
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const item = ev.results[i];
          if (!item) continue;
          const txt = item[0]?.transcript?.trim() ?? "";
          if (!txt) continue;
          if (item.isFinal) fin += (fin ? " " : "") + txt;
          else int += (int ? " " : "") + txt;
        }
        if (fin) setPrompt((p) => (p.trim() ? `${p.trim()} ${fin}` : fin));
        setInterimVoice(int);
      };
      rec.onerror = (ev) => {
        const c = ev?.error ?? "unknown";
        if (c === "not-allowed" || c === "service-not-allowed")
          setVoiceError(
            "Нет доступа к микрофону. Разрешите микрофон в браузере или введите текстом.",
          );
        else if (c === "network")
          setVoiceError("Сервис распознавания речи недоступен. Введите запрос текстом.");
        else if (c !== "aborted" && c !== "no-speech")
          setVoiceError(`Ошибка голосового ввода (${c}).`);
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
      if (listening) stopListening();
      setGenerating(true);
      setError(null);
      setVoiceError(null);
      const userTurn: ConversationTurn = { id: `u-${Date.now()}`, role: "user", text };
      setTurns((prev) => [...prev, userTurn]);
      setPrompt("");
      setInterimVoice("");
      try {
        const history: AiMeetingDraftHistoryItem[] = turns
          .slice(-8)
          .map((t) => ({ role: t.role, text: t.text }));
        const currentDraft = hasDraft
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
          currentDraft,
          history,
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
          res.candidateSlots?.length
            ? res.candidateSlots
            : (res.availability?.suggestedSlots.slice(0, 8) ?? []),
        );
        setTurns((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: "assistant",
            text: res.reasoning,
            changes: res.changesSummary,
            unresolved: res.unresolvedMentions.length > 0 ? res.unresolvedMentions : undefined,
          },
        ]);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось обработать запрос");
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

  const handleCreateDirect = useCallback(async () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return setError("Укажите название встречи.");
    const dt = parseDateInTimezone(dateStr, timeStr, timezone);
    if (!dt) return setError("Укажите корректную дату и время встречи.");
    setError(null);
    setSubmitting(true);
    try {
      await onCreateMeeting({
        title: trimmedTitle,
        description: description.trim() || null,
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
      });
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
    const dt = parseDateInTimezone(dateStr, timeStr, timezone) ?? new Date();
    stopListening();
    onClose();
    onOpenFullForm({
      startDate: dt,
      durationMinutes: Math.max(5, Math.min(1440, Math.round(durationMinutes || 60))),
      participantIds,
      externalAttendeeEmails: externalEmails,
      title: title.trim() || undefined,
      description: description.trim() || undefined,
      recurrence,
      allowExternalGuests,
    });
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

  const statusByUid = useMemo(
    () =>
      new Map(
        (availability?.attendees ?? [])
          .filter((a) => a.userId)
          .map((a) => [a.userId!, BUSY_META[a.selectedSlotStatus]]),
      ),
    [availability],
  );
  const statusByEmail = useMemo(
    () =>
      new Map(
        (availability?.attendees ?? [])
          .filter((a) => a.email)
          .map((a) => [a.email!.toLowerCase(), BUSY_META[a.selectedSlotStatus]]),
      ),
    [availability],
  );
  const summary = availability?.proposedSummary ?? null;
  const isMultiDay = useMemo(
    () =>
      candidateSlots.length > 1 &&
      (new Set(candidateSlots.map((s) => formatZonedDateStr(new Date(s.startAt), timezone))).size >
        1 ||
        Boolean(searchedDateRange)),
    [candidateSlots, searchedDateRange, timezone],
  );
  const displayValue = interimVoice
    ? `${prompt}${prompt && !prompt.endsWith(" ") ? " " : ""}${interimVoice}`
    : prompt;
  const orgUser = userById.get(currentUserId);
  const orgStatus = statusByUid.get(currentUserId);
  const triggerPrompt = () => void handleSubmitPrompt();
  const handlePromptKeyDown = createEnterSubmitKeyDown(triggerPrompt);
  useTextareaEnterSubmit(inputRef, triggerPrompt, open && !generating && !isBusy, hasDraft);

  const selectedStartIso = parseDateInTimezone(dateStr, timeStr, timezone)?.toISOString() ?? null;
  const closeModal = () => {
    if (!isBusy) {
      stopListening();
      onClose();
    }
  };
  const errBanner = (error || voiceError) && (
    <div
      data-testid="ai-meeting-error"
      role="alert"
      className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
    >
      <AlertTriangle className="h-4 w-4 shrink-0" />
      <span>{error || voiceError}</span>
    </div>
  );

  return (
    <Modal
      open={open}
      onClose={closeModal}
      dirty={Boolean(prompt.trim() || hasDraft || turns.length > 0)}
      testId="ai-meeting-modal"
      closeTestId="ai-meeting-modal-close-btn"
      ariaLabel="Создать встречу с ИИ"
      disabled={isBusy}
      size={hasDraft ? "3xl" : "lg"}
      className={`${hasDraft ? "" : "max-w-xl"} transition-[max-width] duration-200`}
      bodyClassName="!p-0 flex flex-1 min-h-0 flex-col overflow-hidden"
      icon={
        <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-line-strong bg-canvas text-accent">
          <Sparkles className="h-4 w-4" />
        </div>
      }
      title="Создать встречу с ИИ"
      subtitle={
        hasDraft
          ? "Уточняйте участников, дату или слот правками — и создайте встречу в один клик"
          : "Опишите встречу текстом или голосом — проверим занятость и подберём слот"
      }
      headerExtra={
        hasDraft && (
          <button
            type="button"
            data-testid="ai-meeting-modal-reset-btn"
            disabled={generating || isBusy}
            onClick={handleReset}
            title="Начать новый черновик"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg disabled:opacity-50 transition"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Заново</span>
          </button>
        )
      }
      footer={({ requestClose }) => (
        <div className="flex w-full flex-wrap items-center justify-between gap-2.5">
          <div>
            {hasDraft && (
              <button
                type="button"
                data-testid="ai-meeting-open-full-form-btn"
                disabled={isBusy || generating}
                onClick={handleSwitchToFullForm}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-xs font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg disabled:opacity-50 transition"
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
              onClick={requestClose}
              className="h-8 rounded-lg border border-line-strong bg-surface px-3.5 text-xs font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg transition"
            >
              Отмена
            </button>
            {hasDraft && (
              <button
                type="button"
                data-testid="ai-meeting-modal-create-btn"
                disabled={isBusy || generating || !title.trim() || !dateStr || !timeStr}
                onClick={() => void handleCreateDirect()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50 transition"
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
      )}
    >
      {!hasDraft ? (
        <div className="lsm-scroll flex-1 overflow-y-auto p-5 space-y-4">
          <div className="rounded-xl border border-line-strong bg-canvas p-3 focus-within:border-accent transition">
            <textarea
              ref={inputRef}
              rows={3}
              enterKeyHint="send"
              data-testid="ai-meeting-prompt-input"
              value={displayValue}
              disabled={generating}
              onChange={(e) => {
                setInterimVoice("");
                setPrompt(e.target.value);
                if (error) setError(null);
              }}
              onKeyDown={handlePromptKeyDown}
              placeholder="Например: Завтра в 15:00 с Дмитрием и Еленой на 45 минут — синк по релизу. Или: Найди свободный слот после среды на час по архитектуре"
              className="w-full resize-none bg-transparent text-sm leading-relaxed text-fg placeholder:text-fg-dim focus:outline-none disabled:opacity-60"
            />
            <div className="mt-2 flex items-center justify-between gap-2 border-t border-line pt-2.5">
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
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${listening ? "border-rose-500/40 bg-rose-500/15 text-rose-400" : "border-line bg-surface text-fg-secondary hover:bg-surface-hover hover:text-fg"}`}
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
                <span className="hidden sm:inline text-[11px] text-fg-dim">
                  Enter — отправить · Shift+Enter — перенос
                </span>
              </div>
              <button
                type="button"
                data-testid="ai-meeting-submit-prompt-btn"
                disabled={generating || displayValue.trim().length < 2}
                onClick={() => void handleSubmitPrompt()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50 transition"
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
          {errBanner}
          <div className="space-y-2">
            <div className="text-[11px] font-medium text-fg-muted">Быстрые примеры:</div>
            <div className="flex flex-col gap-1.5">
              {INITIAL_EXAMPLES.map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={generating}
                  onClick={() => void handleSubmitPrompt(s)}
                  className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-elevated px-3 py-2 text-left text-xs text-fg-secondary hover:border-line-strong hover:bg-surface-hover hover:text-fg transition"
                >
                  <span className="truncate">{s}</span>
                  <Send className="h-3 w-3 shrink-0 text-fg-dim" />
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="lsm-scroll grid flex-1 min-h-0 grid-cols-1 divide-y divide-line overflow-y-auto lg:grid-cols-[336px_minmax(0,1fr)] lg:divide-x lg:divide-y-0 lg:overflow-hidden">
          <div className="flex flex-col bg-surface-subtle lg:min-h-0">
            <div className="flex items-center justify-between border-b border-line px-4 py-2.5 shrink-0">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                Диалог и правки
              </span>
              <span className="text-[10px] text-fg-dim tabular-nums">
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
                  className={turn.role === "user" ? "flex justify-end" : "flex justify-start"}
                >
                  {turn.role === "user" ? (
                    <div className="max-w-[90%] rounded-xl border border-[var(--lsm-bubble-out-border)] bg-[var(--lsm-bubble-out)] px-3 py-2 text-xs leading-relaxed text-[var(--lsm-bubble-out-text)]">
                      {turn.text}
                    </div>
                  ) : (
                    <div className="max-w-[95%] rounded-xl border border-line bg-surface px-3 py-2 text-xs leading-relaxed text-fg-secondary space-y-1.5">
                      <div className="flex items-start gap-1.5">
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                        <span>{turn.text}</span>
                      </div>
                      {turn.changes && turn.changes.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {turn.changes.map((ch) => (
                            <span
                              key={`${turn.id}-${ch}`}
                              className="rounded-md border border-line bg-surface-elevated px-1.5 py-0.5 text-[10px] text-fg-muted"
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
                <div className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-xs text-fg-muted">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                  <span>Обновляю черновик и проверяю слоты...</span>
                </div>
              )}
              <div ref={threadEndRef} />
            </div>
            <div className="border-t border-line bg-surface p-3 space-y-2 shrink-0">
              <div className="flex flex-wrap gap-1">
                {QUICK_REFINEMENTS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={generating || isBusy}
                    onClick={() => void handleSubmitPrompt(chip)}
                    className="rounded-md border border-line bg-surface-elevated px-2 py-0.5 text-[10px] font-medium text-fg-muted hover:border-line-strong hover:text-fg disabled:opacity-50 transition"
                  >
                    {chip}
                  </button>
                ))}
              </div>
              <div className="flex items-end gap-1.5 rounded-xl border border-line-strong bg-canvas px-2.5 py-2 focus-within:border-accent transition">
                <textarea
                  ref={inputRef}
                  rows={2}
                  enterKeyHint="send"
                  data-testid="ai-meeting-refinement-input"
                  value={displayValue}
                  disabled={generating || isBusy}
                  onChange={(e) => {
                    setInterimVoice("");
                    setPrompt(e.target.value);
                    if (error) setError(null);
                  }}
                  onKeyDown={handlePromptKeyDown}
                  placeholder="Попросите правку: «добавь ещё Елену и найди слот после среды»..."
                  className="max-h-24 flex-1 resize-none bg-transparent text-xs leading-relaxed text-fg placeholder:text-fg-dim focus:outline-none disabled:opacity-60"
                />
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    data-testid="ai-meeting-mic-btn"
                    disabled={generating || isBusy}
                    onClick={toggleVoiceInput}
                    title={listening ? "Остановить диктовку" : "Надиктовать правку голосом"}
                    className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${listening ? "bg-rose-500/20 text-rose-400" : "text-fg-muted hover:bg-surface-hover hover:text-fg"}`}
                  >
                    {listening ? (
                      <MicOff className="h-3.5 w-3.5" />
                    ) : (
                      <Mic className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    data-testid="ai-meeting-send-refinement-btn"
                    disabled={generating || isBusy || displayValue.trim().length < 2}
                    onClick={() => void handleSubmitPrompt()}
                    aria-label="Применить правку"
                    className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-white hover:bg-accent-hover disabled:opacity-45 transition"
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

          <div className="lsm-scroll flex-1 p-4 sm:p-5 space-y-4 lg:overflow-y-auto">
            {errBanner}
            <div className="space-y-2.5">
              <div>
                <label
                  htmlFor="ai-meeting-title-input"
                  className="mb-1 block text-[11px] font-medium text-fg-muted"
                >
                  Название встречи
                </label>
                <input
                  id="ai-meeting-title-input"
                  type="text"
                  maxLength={120}
                  data-testid="ai-meeting-title-input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Название встречи"
                  className="h-9 w-full rounded-lg border border-line-strong bg-canvas px-3 text-sm font-medium text-fg placeholder:text-fg-dim focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="ai-meeting-description-input"
                  className="mb-1 block text-[11px] font-medium text-fg-muted"
                >
                  Повестка / описание
                </label>
                <textarea
                  id="ai-meeting-description-input"
                  rows={2}
                  maxLength={2000}
                  data-testid="ai-meeting-description-input"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Краткая повестка встречи..."
                  className="w-full resize-none rounded-lg border border-line-strong bg-canvas px-3 py-2 text-xs leading-relaxed text-fg placeholder:text-fg-dim focus:border-accent focus:outline-none"
                />
              </div>
            </div>

            <div className="rounded-xl border border-line bg-surface-elevated p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                  <CalendarClock className="h-3.5 w-3.5 text-accent" />
                  Дата и время ({timezone})
                </span>
                {recurrence && recurrence.frequency !== "none" && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-accent/30 bg-[var(--lsm-accent-soft)] px-2 py-0.5 text-[11px] font-medium text-accent">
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
                  <label
                    htmlFor="ai-meeting-date-input"
                    className="mb-1 flex items-center gap-1 text-[10px] text-fg-muted"
                  >
                    <Calendar className="h-3 w-3" />
                    Дата
                  </label>
                  <input
                    id="ai-meeting-date-input"
                    type="date"
                    data-testid="ai-meeting-date-input"
                    value={dateStr}
                    onChange={(e) => {
                      setSearchedDateRange(null);
                      setDateStr(e.target.value);
                    }}
                    className="h-8 w-full rounded-lg border border-line-strong bg-canvas px-2.5 text-xs font-medium text-fg tabular-nums focus:border-accent focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="ai-meeting-time-input"
                    className="mb-1 flex items-center gap-1 text-[10px] text-fg-muted"
                  >
                    <Clock className="h-3 w-3" />
                    Начало
                  </label>
                  <input
                    id="ai-meeting-time-input"
                    type="time"
                    data-testid="ai-meeting-time-input"
                    value={timeStr}
                    onChange={(e) => setTimeStr(e.target.value)}
                    className="h-8 w-full rounded-lg border border-line-strong bg-canvas px-2.5 text-xs font-medium text-fg tabular-nums focus:border-accent focus:outline-none"
                  />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label
                    htmlFor="ai-meeting-duration-select"
                    className="mb-1 block text-[10px] text-fg-muted"
                  >
                    Длительность
                  </label>
                  <select
                    id="ai-meeting-duration-select"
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
              {summary && (
                <div
                  data-testid="ai-meeting-availability-banner"
                  className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${summary.conflictCount > 0 ? "border-rose-500/35 bg-rose-500/10 text-rose-400" : summary.tentativeCount > 0 ? "border-amber-500/35 bg-amber-500/10 text-amber-400" : "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"}`}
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
              {candidateSlots.length > 0 && (
                <div className="space-y-1.5 pt-0.5">
                  <div className="flex items-center justify-between text-[11px] text-fg-muted">
                    <span>
                      {searchedDateRange
                        ? `Свободные окна (${formatShortHumanDate(searchedDateRange.fromDateStr)} – ${formatShortHumanDate(searchedDateRange.toDateStr)})`
                        : "Подходящие окна"}
                    </span>
                    <span className="text-[10px] text-fg-dim">Нажмите для выбора</span>
                  </div>
                  <div data-testid="ai-meeting-candidate-slots" className="flex flex-wrap gap-1.5">
                    {candidateSlots.slice(0, 8).map((slot) => {
                      const slotDate = formatZonedDateStr(new Date(slot.startAt), timezone);
                      const sHM = formatZonedHM(slot.startAt, timezone);
                      const eHM = formatZonedHM(slot.endAt, timezone);
                      const sel = slotDate === dateStr && sHM === timeStr;
                      return (
                        <button
                          key={slot.startAt}
                          type="button"
                          data-testid={`ai-slot-${slotDate}-${sHM}`}
                          onClick={() => {
                            const st = new Date(slot.startAt);
                            if (Number.isFinite(st.getTime())) {
                              setDateStr(formatZonedDateStr(st, timezone));
                              setTimeStr(formatZonedHM(slot.startAt, timezone));
                            }
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium tabular-nums transition ${sel ? "border-accent bg-accent text-white" : slot.allFree ? "border-line-strong bg-surface text-fg hover:border-emerald-500/50 hover:bg-emerald-500/10" : "border-line bg-surface text-fg-muted hover:bg-surface-hover"}`}
                        >
                          {isMultiDay && (
                            <span className={sel ? "opacity-90" : "text-fg-muted"}>
                              {formatShortHumanDate(slotDate)}
                            </span>
                          )}
                          <span>
                            {sHM}–{eHM}
                          </span>
                          <span
                            className={`text-[10px] ${sel ? "text-white/85" : slot.allFree ? "text-emerald-400" : "text-amber-400"}`}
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

            <div className="rounded-xl border border-line bg-surface-elevated p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                  <Users className="h-3.5 w-3.5 text-accent" />
                  Участники ({1 + participantIds.length + externalEmails.length})
                </span>
                <button
                  type="button"
                  data-testid="ai-meeting-add-participant-toggle"
                  onClick={() => setAddSearchOpen((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-fg-secondary hover:bg-surface-hover hover:text-fg transition"
                >
                  <Plus className="h-3 w-3" />
                  <span>Добавить</span>
                </button>
              </div>
              {addSearchOpen && (
                <div className="rounded-lg border border-line-strong bg-surface p-2 space-y-1.5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-dim" />
                    <input
                      type="text"
                      data-testid="ai-meeting-add-participant-search"
                      value={addSearch}
                      onChange={(e) => setAddSearch(e.target.value)}
                      placeholder="Поиск сотрудника по имени или тегу..."
                      className="h-8 w-full rounded-md border border-line bg-canvas pl-8 pr-2.5 text-xs text-fg placeholder:text-fg-dim focus:border-accent focus:outline-none"
                    />
                  </div>
                  <div className="lsm-scroll max-h-32 overflow-y-auto space-y-0.5">
                    {addableColleagues.length === 0 ? (
                      <div className="py-2 text-center text-[11px] text-fg-dim">
                        Никого не найдено
                      </div>
                    ) : (
                      addableColleagues.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => {
                            setParticipantIds((p) => [...p, u.id]);
                            setAddSearch("");
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs text-fg hover:bg-surface-hover transition"
                        >
                          <span className="truncate">{u.displayName}</span>
                          <Plus className="h-3.5 w-3.5 shrink-0 text-accent" />
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
              <div data-testid="ai-meeting-participants-list" className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <div
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(orgUser?.displayName ?? "Вы")}`}
                    >
                      {getInitials(orgUser?.displayName ?? "Вы")}
                    </div>
                    <span className="truncate text-xs font-medium text-fg">
                      {orgUser?.displayName ?? "Вы"}
                    </span>
                    <span className="rounded bg-[var(--lsm-accent-soft)] px-1.5 py-0.5 text-[9px] font-semibold text-accent">
                      Вы
                    </span>
                  </div>
                  {orgStatus && (
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${orgStatus.badgeClass}`}
                    >
                      {orgStatus.shortLabel}
                    </span>
                  )}
                </div>
                {participantIds.map((uid) => {
                  const u = userById.get(uid);
                  if (!u) return null;
                  const st = statusByUid.get(uid);
                  return (
                    <div
                      key={uid}
                      data-testid={`ai-meeting-participant-${uid}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <div
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-semibold text-white ${getAvatarGradient(u.displayName)}`}
                        >
                          {getInitials(u.displayName)}
                        </div>
                        <span className="truncate text-xs font-medium text-fg">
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
                          onClick={() => setParticipantIds((p) => p.filter((id) => id !== uid))}
                          aria-label={`Убрать ${u.displayName}`}
                          className="rounded p-0.5 text-fg-dim hover:bg-surface-hover hover:text-rose-400 transition"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
                {externalEmails.map((email) => {
                  const st = statusByEmail.get(email.toLowerCase());
                  return (
                    <div
                      key={email}
                      className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-xs text-fg">{email}</span>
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
                            setExternalEmails((p) =>
                              p.filter((e) => e.toLowerCase() !== email.toLowerCase()),
                            )
                          }
                          aria-label={`Убрать ${email}`}
                          className="rounded p-0.5 text-fg-dim hover:bg-surface-hover hover:text-rose-400 transition"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {exchangeConnected && (
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-surface-elevated px-3 py-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <Server className="h-4 w-4 shrink-0 text-cyan-400" />
                  <span className="font-medium text-fg">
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
    </Modal>
  );
}
