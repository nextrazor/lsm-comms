import type { SpeakerPrivilegeTier, TranscriptUtteranceDTO } from "@lsm/shared/agent";
import { connectorFetch } from "../lib/http-client.js";

export interface CommsSessionContext {
  apiBaseUrl: string;
  bearerToken: string;
  conversationId: string;
  sessionId: string;
  requesterUserId?: string | null;
  requesterIdentity?: string | null;
  requesterName?: string | null;
  requesterTier?: SpeakerPrivilegeTier;
  transcriptBuffer?: ReadonlyArray<TranscriptUtteranceDTO>;
  calendarSessionId?: string | null;
  calendarBearerToken?: string | null;
}

export function buildRequesterHeaders(ctx: CommsSessionContext): Record<string, string> {
  const h: Record<string, string> = { authorization: `Bearer ${ctx.bearerToken}` };
  if (ctx.requesterUserId) h["x-lsm-requester-user-id"] = ctx.requesterUserId;
  if (ctx.requesterIdentity) h["x-lsm-requester-identity"] = ctx.requesterIdentity;
  if (ctx.requesterName) h["x-lsm-requester-name"] = encodeURIComponent(ctx.requesterName);
  if (ctx.requesterTier) h["x-lsm-requester-tier"] = ctx.requesterTier;
  return h;
}

async function commsJson<T>(
  ctx: CommsSessionContext,
  subPath: string,
  errSummary: string,
  opts?: { method?: string; body?: unknown },
): Promise<{ ok: true; data: T } | { ok: false; summary: string; error: string }> {
  const res = await connectorFetch(`${ctx.apiBaseUrl}${subPath}`, {
    method: opts?.method ?? "GET",
    headers: buildRequesterHeaders(ctx),
    bearerToken: ctx.bearerToken,
    body: opts?.body,
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    return {
      ok: false,
      summary: errBody.error || errSummary,
      error: errBody.error || `HTTP ${res.status}`,
    };
  }
  return { ok: true, data: (await res.json()) as T };
}

export async function commsListUsers(ctx: CommsSessionContext, args: { query?: string }) {
  const r = await commsJson<{
    users: Array<{ id: string; displayName: string; email: string | null; tags: string[] }>;
  }>(
    ctx,
    `/comms/users${args.query ? `?q=${encodeURIComponent(args.query)}` : ""}`,
    "Не удалось получить список сотрудников",
  );
  if (!r.ok) return r;
  return {
    ok: true,
    users: r.data.users,
    summary: `Найдено сотрудников: ${r.data.users.length} (${r.data.users
      .slice(0, 5)
      .map((u) => u.displayName)
      .join(", ")})`,
  };
}

interface CommsMeetingListItem {
  id: string;
  title: string;
  status?: string;
  scheduledAt: string | null;
  endedAt?: string | null;
  createdAt?: string | null;
  durationMinutes?: number | null;
  url: string;
  hasSummary?: boolean;
  hasTranscript?: boolean;
  transcriptSegmentsCount?: number;
  summaryPreview?: string | null;
}

export async function commsListMeetings(
  ctx: CommsSessionContext,
  args: { query?: string; status?: string; limit?: number } = {},
) {
  const params = new URLSearchParams();
  if (args.query?.trim()) params.set("q", args.query.trim());
  if (
    args.status === "all" ||
    args.status === "upcoming" ||
    args.status === "ended" ||
    args.status === "active"
  ) {
    params.set("status", args.status);
  }
  if (typeof args.limit === "number" && Number.isFinite(args.limit)) {
    params.set("limit", String(Math.min(50, Math.max(1, Math.round(args.limit)))));
  }
  const qs = params.toString();
  const r = await commsJson<{ meetings: CommsMeetingListItem[] }>(
    ctx,
    `/comms/meetings${qs ? `?${qs}` : ""}`,
    "Не удалось получить список встреч",
  );
  if (!r.ok) return r;
  const meetings = r.data.meetings ?? [];
  const preview = meetings
    .slice(0, 6)
    .map((m) => {
      const tags = [
        m.status === "ended" ? "завершена" : m.status === "active" ? "идёт" : null,
        m.hasSummary ? "есть итоги" : null,
        m.hasTranscript ? `транскрипт: ${m.transcriptSegmentsCount ?? 1}` : null,
      ]
        .filter(Boolean)
        .join(", ");
      return `${m.title}${tags ? ` (${tags})` : ""}`;
    })
    .join("; ");
  return {
    ok: true,
    meetings,
    summary: meetings.length
      ? `Найдено встреч в LSM.Comms: ${meetings.length} (${preview})`
      : args.query?.trim()
        ? `Встреч по запросу «${args.query.trim()}» не найдено.`
        : "Доступных встреч в LSM.Comms не найдено.",
  };
}

interface CommsMeetingResultsPayload {
  meeting: {
    id: string;
    title: string;
    description?: string | null;
    status: string;
    scheduledAt: string | null;
    endedAt: string | null;
    createdAt?: string | null;
    durationMinutes: number | null;
    url: string;
  };
  accessDenied: boolean;
  accessDeniedReason?: string;
  participants: Array<{ displayName: string; role: string }>;
  insights: {
    summary: string;
    decisions: string[];
    actionItems: Array<{
      id: string;
      text: string;
      assigneeName?: string | null;
      dueDate?: string | null;
      status?: string;
    }>;
    openQuestions: string[];
    updatedAt: string;
  } | null;
  totalTranscriptSegments?: number;
  transcript: Array<{ speakerName: string; text: string; startedAt: string }>;
  chatMessages: Array<{ senderName: string; type: string; content: string; createdAt: string }>;
}

export async function commsGetMeetingResults(
  ctx: CommsSessionContext,
  args: {
    meetingId?: string;
    query?: string;
    transcriptQuery?: string;
    includeTranscript?: boolean;
  },
) {
  if (ctx.requesterTier === "external") {
    return {
      ok: false,
      summary: "Внешним участникам недоступны итоги и транскрипты корпоративных встреч",
      error: "Forbidden for external guest",
    };
  }
  let targetId = args.meetingId?.trim() || "";
  if (!targetId) {
    const listed = await commsListMeetings(ctx, {
      query: args.query?.trim() || undefined,
      status: "all",
      limit: 15,
    });
    if (!listed.ok) return listed;
    const candidates = listed.meetings ?? [];
    if (candidates.length === 0) {
      return {
        ok: true,
        meeting: null,
        insights: null,
        transcript: [],
        chatMessages: [],
        summary: args.query?.trim()
          ? `Не найдено доступных встреч по запросу «${args.query.trim()}».`
          : "Не найдено доступных прошедших или активных встреч.",
      };
    }
    const withResults = candidates.filter((m) => m.hasSummary || m.hasTranscript);
    const chosen = withResults[0] ?? candidates[0]!;
    targetId = chosen.id;
  }

  const params = new URLSearchParams();
  if (args.transcriptQuery?.trim()) params.set("q", args.transcriptQuery.trim());
  if (args.includeTranscript === false) params.set("includeTranscript", "false");
  const qs = params.toString();

  const r = await commsJson<CommsMeetingResultsPayload>(
    ctx,
    `/comms/meetings/${encodeURIComponent(targetId)}/results${qs ? `?${qs}` : ""}`,
    "Не удалось загрузить итоги встречи",
  );
  if (!r.ok) return r;
  const d = r.data;
  if (d.accessDenied) {
    return {
      ok: false,
      title: d.meeting.title,
      url: d.meeting.url,
      meeting: d.meeting,
      summary:
        d.accessDeniedReason ||
        "Доступ к итогам и транскрипту этой встречи ограничен организатором.",
      error: "Forbidden by transcriptAccess",
    };
  }
  const hasInsights = Boolean(
    d.insights &&
      (d.insights.summary.trim() ||
        d.insights.decisions.length > 0 ||
        d.insights.actionItems.length > 0 ||
        d.insights.openQuestions.length > 0),
  );
  const parts = [
    `Встреча «${d.meeting.title}»`,
    hasInsights
      ? `итоги готовы (решений: ${d.insights!.decisions.length}, задач: ${d.insights!.actionItems.length})`
      : "AI-резюме не сформировано",
    d.transcript.length > 0
      ? `реплик транскрипта: ${d.transcript.length}${d.totalTranscriptSegments && d.totalTranscriptSegments > d.transcript.length ? ` из ${d.totalTranscriptSegments}` : ""}`
      : "транскрипт пуст",
  ];
  return {
    ok: true,
    title: d.meeting.title,
    url: d.meeting.url,
    meeting: d.meeting,
    participants: d.participants,
    insights: d.insights,
    totalTranscriptSegments: d.totalTranscriptSegments ?? d.transcript.length,
    transcript: d.transcript,
    chatMessages: d.chatMessages,
    summary: parts.join(" · "),
  };
}

export async function commsCreateMeeting(
  ctx: CommsSessionContext,
  args: {
    title: string;
    scheduledAt?: string;
    durationMinutes?: number;
    description?: string;
    participantIds?: string[];
  },
) {
  const scheduledAt =
    args.scheduledAt && !Number.isNaN(Date.parse(args.scheduledAt))
      ? new Date(args.scheduledAt).toISOString()
      : new Date(Date.now() + 86_400_000).toISOString();
  const r = await commsJson<{
    meeting: {
      id: string;
      title: string;
      scheduledAt: string;
      durationMinutes: number;
      url: string;
    };
  }>(ctx, "/comms/meetings", "Не удалось создать встречу в LSM.Comms", {
    method: "POST",
    body: {
      title: args.title.trim().slice(0, 120),
      description: args.description,
      scheduledAt,
      durationMinutes: Math.min(1440, Math.max(5, Number(args.durationMinutes ?? 30))),
      participantIds: args.participantIds ?? [],
    },
  });
  if (!r.ok) return r;
  return {
    ok: true,
    meeting: r.data.meeting,
    url: r.data.meeting.url,
    summary: `Запланирована встреча «${r.data.meeting.title}» (${r.data.meeting.durationMinutes} мин)`,
  };
}

export async function commsSendChatMessage(ctx: CommsSessionContext, args: { content: string }) {
  const res = await connectorFetch(
    `${ctx.apiBaseUrl}/conversations/${ctx.conversationId}/messages`,
    {
      method: "POST",
      bearerToken: ctx.bearerToken,
      body: { content: args.content.trim().slice(0, 8000), type: "text" },
    },
  );
  return res.ok
    ? { ok: true, summary: "Отправлено сообщение в чат встречи" }
    : { ok: false, summary: "Не удалось отправить сообщение в чат", error: `HTTP ${res.status}` };
}

export async function commsReadChatHistory(
  ctx: CommsSessionContext,
  args: { limit?: number; query?: string },
) {
  if (ctx.requesterTier === "external")
    return {
      ok: false,
      summary: "Внешним участникам недоступна история чата встречи",
      error: "Forbidden for external guest",
    };
  const r = await commsJson<{
    messages?: Array<{
      id: string;
      senderName: string;
      senderRole: string;
      type: string;
      content: string;
      createdAt: string;
    }>;
  }>(ctx, `/conversations/${ctx.conversationId}/messages`, "Не удалось прочитать историю чата");
  if (!r.ok) return r;
  const q = (args.query ?? "").trim().toLowerCase().replace(/ё/g, "е");
  const all = r.data.messages ?? [];
  const filtered = q
    ? all.filter(
        (m) =>
          m.content.toLowerCase().replace(/ё/g, "е").includes(q) ||
          m.senderName.toLowerCase().replace(/ё/g, "е").includes(q),
      )
    : all;
  const recent = filtered.slice(-Math.min(50, Math.max(1, Number(args.limit ?? 20))));
  if (!recent.length)
    return {
      ok: true,
      messages: [],
      summary: q
        ? `В чате не найдено сообщений по запросу «${args.query}».`
        : "Чат встречи пока пуст.",
    };
  const preview = recent
    .slice(-8)
    .map((m) => `[${m.createdAt.slice(11, 16)}] ${m.senderName}: ${m.content.slice(0, 160)}`)
    .join("\n");
  return {
    ok: true,
    messages: recent,
    summary: `Сообщений из чата (${recent.length}):\n${preview}`,
  };
}

export async function meetingSearchTranscript(
  ctx: CommsSessionContext,
  args: { query?: string; speaker?: string; limit?: number },
) {
  if (ctx.requesterTier === "external")
    return {
      ok: false,
      summary: "Внешним участникам недоступен поиск по транскрипту",
      error: "Forbidden for external guest",
    };
  const buf = ctx.transcriptBuffer ?? [];
  if (!buf.length)
    return { ok: true, matches: [], summary: "Буфер транскрипта встречи пока пуст." };
  const norm = (s: string) => s.toLowerCase().replace(/ё/g, "е").trim();
  const speakerFilter = args.speaker ? norm(args.speaker) : "";
  const queryNorm = args.query ? norm(args.query) : "";
  let candidates = speakerFilter
    ? buf.filter((u) => norm(u.speakerName).includes(speakerFilter))
    : buf;
  if (queryNorm) {
    const exact = candidates.filter((u) => norm(u.text).includes(queryNorm));
    if (exact.length) candidates = exact;
    else {
      const toks = queryNorm
        .split(/\s+/)
        .map((t) => t.replace(/[^\p{L}\p{N}_-]+/gu, ""))
        .filter((t) => t.length >= 2);
      candidates = toks.length
        ? candidates
            .map((u) => ({
              u,
              score: toks.reduce((a, t) => a + (norm(u.text).includes(t) ? 1 : 0), 0),
            }))
            .filter((x) => x.score > 0)
            .sort((a, b) => b.score - a.score)
            .map((x) => x.u)
        : [];
    }
  }
  const slice = candidates.slice(-Math.min(30, Math.max(1, Number(args.limit ?? 15))));
  if (!slice.length)
    return {
      ok: true,
      matches: [],
      summary: `В транскрипте встречи (${buf.length} реплик) совпадений не найдено.`,
    };
  const matches = slice.map((u) => ({
    speakerName: u.speakerName,
    text: u.text,
    startedAt: u.startedAt,
  }));
  const lines = matches
    .slice(-10)
    .map((m) => `[${m.startedAt.slice(11, 19)}] ${m.speakerName}: ${m.text.slice(0, 200)}`)
    .join("\n");
  return {
    ok: true,
    matches,
    summary: `Найдено реплик в транскрипте (${matches.length} из ${buf.length}):\n${lines}`,
  };
}
