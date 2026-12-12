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

export async function commsListMeetings(ctx: CommsSessionContext) {
  const r = await commsJson<{
    meetings: Array<{ id: string; title: string; scheduledAt: string | null; url: string }>;
  }>(ctx, "/comms/meetings", "Не удалось получить список встреч");
  if (!r.ok) return r;
  return {
    ok: true,
    meetings: r.data.meetings,
    summary: `Актуальных встреч в LSM.Comms: ${r.data.meetings.length}`,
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
      durationMinutes: Math.min(480, Math.max(5, Number(args.durationMinutes ?? 30))),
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
