import type { MeetingRecurrenceRule } from "@lsm/shared/client";

export interface BrowserSpeechRec {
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

export const getSpeechCtor = (): (new () => BrowserSpeechRec) | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRec;
    webkitSpeechRecognition?: new () => BrowserSpeechRec;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export const INITIAL_EXAMPLES = [
  "Завтра в 15:00 на 45 минут — синк по релизу",
  "Найди свободный слот после среды на час по архитектуре",
  "Еженедельно в понедельник в 11:00 на 30 минут — планёрка",
];

export const QUICK_REFINEMENTS = [
  "Найди другой свободный слот",
  "Найди слот после среды",
  "Сделай на 30 минут",
  "Сделай еженедельной",
];

export interface ConversationTurn {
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
  timezone?: string;
  recurrence?: MeetingRecurrenceRule | null;
  allowExternalGuests?: boolean;
}

export function filterAiAddableUsers<
  T extends { id: string; displayName: string; email?: string | null; tags?: string[] | null },
>(
  users: readonly T[],
  currentUserId: string,
  participantSet: ReadonlySet<string>,
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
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
}
