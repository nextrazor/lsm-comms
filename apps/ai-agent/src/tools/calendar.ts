import type {
  CalendarAvailabilityResponseDTO,
  ConnectorCalendarScheduleResponseDTO,
} from "@lsm/shared/agent";
import { connectorFetch } from "../lib/http-client.js";
import { buildRequesterHeaders, type CommsSessionContext } from "./comms.js";

const toValidIso = (raw?: string | null) => {
  const ms = raw ? Date.parse(raw.trim()) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
};

function fmtTime(iso: string, tz?: string): string {
  try {
    return new Intl.DateTimeFormat("ru-RU", {
      timeZone: tz || "UTC",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 16).replace("T", " ");
  }
}

function resolveCalendarAuth(
  ctx: CommsSessionContext,
  kind: "availability" | "schedule",
):
  | { sessionId: string; bearerToken: string }
  | { error: { ok: false; summary: string; error: string } } {
  if (ctx.requesterTier === "external")
    return {
      error: {
        ok: false,
        summary: "Внешним участникам недоступен корпоративный календарь.",
        error: "Forbidden for external guest",
      },
    };
  const sessionId = ctx.calendarSessionId ?? ctx.sessionId;
  const bearerToken = ctx.calendarBearerToken ?? ctx.bearerToken;
  if (!sessionId || sessionId.startsWith("chat-mention:") || !bearerToken) {
    return {
      error: {
        ok: false,
        summary:
          "Календарь Exchange доступен в контексте активной встречи. Используйте список встреч LSM.Comms.",
        error: `No active meeting session for calendar ${kind}`,
      },
    };
  }
  return { sessionId, bearerToken };
}

export async function calendarCheckAvailability(
  ctx: CommsSessionContext,
  args: {
    from?: string;
    to?: string;
    queries?: string[];
    userIds?: string[];
    emails?: string[];
    durationMinutes?: number;
    slotStepMinutes?: number;
    proposedStartAt?: string;
    timezone?: string;
    includeOrganizer?: boolean;
  },
): Promise<{
  ok: boolean;
  summary: string;
  availability?: CalendarAvailabilityResponseDTO;
  error?: string;
}> {
  const auth = resolveCalendarAuth(ctx, "availability");
  if ("error" in auth) return auth.error;
  const stepRaw = Number(args.slotStepMinutes ?? 30);
  const body: Record<string, unknown> = {
    requesterUserId: ctx.requesterUserId ?? null,
    requesterIdentity: ctx.requesterIdentity ?? null,
    requesterName: ctx.requesterName ?? null,
    requesterTier: ctx.requesterTier,
    includeOrganizer: args.includeOrganizer ?? true,
    durationMinutes: Math.min(1440, Math.max(5, Math.round(Number(args.durationMinutes ?? 30)))),
    slotStepMinutes: stepRaw === 15 ? 15 : stepRaw === 60 ? 60 : 30,
  };
  const from = toValidIso(args.from);
  const to = toValidIso(args.to);
  const proposedStartAt = toValidIso(args.proposedStartAt);
  if (from) body.from = from;
  if (to) body.to = to;
  if (proposedStartAt) body.proposedStartAt = proposedStartAt;
  if (args.timezone?.trim()) body.timezone = args.timezone.trim().slice(0, 64);
  if (args.queries?.length)
    body.queries = args.queries
      .map((q) => String(q).trim())
      .filter(Boolean)
      .slice(0, 20);
  if (args.userIds?.length) body.userIds = args.userIds.map(String).slice(0, 50);
  if (args.emails?.length) body.emails = args.emails.map(String).slice(0, 30);

  const res = await connectorFetch(
    `${ctx.apiBaseUrl}/sessions/${encodeURIComponent(auth.sessionId)}/calendar/availability`,
    {
      method: "POST",
      headers: buildRequesterHeaders(ctx),
      bearerToken: auth.bearerToken,
      body,
      timeoutMs: 15_000,
    },
  );
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    return {
      ok: false,
      summary: err.error || `Не удалось проверить занятость в календаре (HTTP ${res.status})`,
      error: err.error || `HTTP ${res.status}`,
    };
  }
  const data = (await res.json()) as CalendarAvailabilityResponseDTO;
  const tz = data.timezone || args.timezone || "UTC";
  const parts: string[] = [];
  if (data.proposedSummary) {
    const ps = data.proposedSummary;
    parts.push(
      ps.allFree
        ? `Предложенное время ${fmtTime(ps.startAt, tz)} свободно для всех (${ps.freeCount}/${ps.totalCount}).`
        : `На ${fmtTime(ps.startAt, tz)} свободны ${ps.freeCount} из ${ps.totalCount} (конфликтов: ${ps.conflictCount}).`,
    );
  }
  const best = (data.suggestedSlots ?? []).slice(0, 4);
  parts.push(
    best.length
      ? `Подходящие слоты (${tz}): ${best.map((s) => `${fmtTime(s.startAt, tz)} (${s.allFree ? "все свободны" : `${s.availableCount}/${s.totalCount} свободны`})`).join("; ")}.`
      : "Свободных слотов в заданном окне не найдено.",
  );
  if (data.ewsWarning) parts.push(`Примечание Exchange: ${data.ewsWarning}`);
  return { ok: true, availability: data, summary: parts.join(" ") };
}

export async function calendarListSchedule(
  ctx: CommsSessionContext,
  args: { from?: string; to?: string; timezone?: string; includeCancelled?: boolean },
): Promise<{
  ok: boolean;
  summary: string;
  schedule?: ConnectorCalendarScheduleResponseDTO;
  error?: string;
}> {
  const auth = resolveCalendarAuth(ctx, "schedule");
  if ("error" in auth) return auth.error;
  const params = new URLSearchParams();
  const from = toValidIso(args.from);
  const to = toValidIso(args.to);
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  if (args.timezone?.trim()) params.set("timezone", args.timezone.trim().slice(0, 64));
  if (args.includeCancelled) params.set("includeCancelled", "true");
  if (ctx.requesterUserId) params.set("requesterUserId", ctx.requesterUserId);
  if (ctx.requesterIdentity) params.set("requesterIdentity", ctx.requesterIdentity);
  const qs = params.toString();
  const res = await connectorFetch(
    `${ctx.apiBaseUrl}/sessions/${encodeURIComponent(auth.sessionId)}/calendar/schedule${qs ? `?${qs}` : ""}`,
    {
      headers: buildRequesterHeaders(ctx),
      bearerToken: auth.bearerToken,
      timeoutMs: 15_000,
    },
  );
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    return {
      ok: false,
      summary: err.error || `Не удалось загрузить расписание (HTTP ${res.status})`,
      error: err.error || `HTTP ${res.status}`,
    };
  }
  const data = (await res.json()) as ConnectorCalendarScheduleResponseDTO;
  const tz = data.timezone || args.timezone || "UTC";
  if (!data.items?.length)
    return {
      ok: true,
      schedule: data,
      summary: `У ${data.userName} нет запланированных событий в выбранном периоде.`,
    };
  const list = data.items
    .slice(0, 10)
    .map((ev) => `${fmtTime(ev.startAt, tz)} — ${ev.title} (${ev.source})`)
    .join("; ");
  return {
    ok: true,
    schedule: data,
    summary: `Расписание ${data.userName} (событий: ${data.items.length}, ${tz}): ${list}`,
  };
}
