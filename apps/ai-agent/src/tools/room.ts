import { connectorFetch } from "../lib/http-client.js";
import { buildRequesterHeaders, type CommsSessionContext, commsSendChatMessage } from "./comms.js";

export interface RoomToolResponse {
  ok: boolean;
  summary: string;
  error?: string;
  [k: string]: unknown;
}

const reqPayload = (ctx: CommsSessionContext, reason?: string) => ({
  requesterUserId: ctx.requesterUserId ?? null,
  requesterIdentity: ctx.requesterIdentity ?? null,
  requesterName: ctx.requesterName ?? null,
  requesterTier: ctx.requesterTier,
  ...(reason ? { reason: reason.slice(0, 480) } : {}),
});

async function callRoom(
  ctx: CommsSessionContext,
  suffix: string,
  method: "GET" | "POST",
  body?: Record<string, unknown>,
): Promise<RoomToolResponse> {
  const res = await connectorFetch(`${ctx.apiBaseUrl}/sessions/${ctx.sessionId}${suffix}`, {
    method,
    headers: buildRequesterHeaders(ctx),
    bearerToken: ctx.bearerToken,
    body: method === "POST" ? (body ?? {}) : undefined,
    timeoutMs: 12_000,
  });
  const data = (await res.json().catch(() => ({}))) as Partial<RoomToolResponse>;
  if (!res.ok || data.ok === false) {
    return {
      ...data,
      ok: false,
      summary: data.summary || data.error || `Ошибка управления комнатой (HTTP ${res.status})`,
      error: data.error || `HTTP ${res.status}`,
    };
  }
  return { ...data, ok: true, summary: data.summary || "Действие в комнате выполнено" };
}

export const roomGetState = (ctx: CommsSessionContext) => callRoom(ctx, "/room/state", "GET");

export const roomRecording = (
  ctx: CommsSessionContext,
  args: {
    action: "start" | "stop";
    mode?: "audio_video" | "audio_only";
    layout?: "smart" | "speaker";
    reason?: string;
  },
) =>
  callRoom(ctx, "/room/recording", "POST", {
    ...reqPayload(ctx, args.reason),
    action: args.action,
    ...(args.mode ? { mode: args.mode } : {}),
    ...(args.layout ? { layout: args.layout } : {}),
  });

export const roomModerate = (
  ctx: CommsSessionContext,
  args: {
    action:
      | "mute_audio"
      | "mute_video"
      | "mute_all"
      | "kick"
      | "restrict_publish"
      | "allow_publish";
    targetIdentity?: string;
    targetName?: string;
    reason?: string;
  },
) =>
  callRoom(ctx, "/room/moderate", "POST", {
    ...reqPayload(ctx, args.reason),
    action: args.action,
    ...(args.targetIdentity ? { targetIdentity: args.targetIdentity } : {}),
    ...(args.targetName ? { targetName: args.targetName } : {}),
  });

export const roomLobbyAction = (
  ctx: CommsSessionContext,
  args: {
    action: "list" | "admit" | "reject" | "admit_all";
    requestId?: string;
    guestName?: string;
    reason?: string;
  },
) =>
  callRoom(ctx, "/room/lobby", "POST", {
    ...reqPayload(ctx, args.reason),
    action: args.action,
    ...(args.requestId ? { requestId: args.requestId } : {}),
    ...(args.guestName ? { guestName: args.guestName } : {}),
  });

export const roomUpdateSettings = (
  ctx: CommsSessionContext,
  args: { title?: string; lobbyEnabled?: boolean; allowExternalGuests?: boolean; reason?: string },
) =>
  callRoom(ctx, "/room/settings", "POST", {
    ...reqPayload(ctx, args.reason),
    ...(args.title !== undefined ? { title: args.title } : {}),
    ...(args.lobbyEnabled !== undefined ? { lobbyEnabled: args.lobbyEnabled } : {}),
    ...(args.allowExternalGuests !== undefined
      ? { allowExternalGuests: args.allowExternalGuests }
      : {}),
  });

export const roomInviteColleague = (
  ctx: CommsSessionContext,
  args: { userId?: string; query?: string; withVideo?: boolean; reason?: string },
) =>
  callRoom(ctx, "/room/invite", "POST", {
    ...reqPayload(ctx, args.reason),
    ...(args.userId ? { userId: args.userId } : {}),
    ...(args.query ? { query: args.query } : {}),
    withVideo: args.withVideo ?? true,
  });

export const roomEndMeeting = (ctx: CommsSessionContext, args: { reason?: string }) =>
  callRoom(ctx, "/room/end", "POST", reqPayload(ctx, args.reason));

export async function roomCreatePoll(
  ctx: CommsSessionContext,
  args: { question: string; options: string[]; allowMultiple?: boolean; isAnonymous?: boolean },
): Promise<RoomToolResponse> {
  if (ctx.requesterTier === "external")
    return {
      ok: false,
      summary: "Внешним гостям запрещено создавать опросы в комнате",
      error: "Forbidden for external guest",
    };
  const question = args.question.trim().slice(0, 300);
  const options = args.options
    .map((o) => String(o).trim().slice(0, 140))
    .filter(Boolean)
    .slice(0, 10);
  if (!question || options.length < 2)
    return {
      ok: false,
      summary: "Для опроса нужны вопрос и минимум два варианта ответа",
      error: "Invalid poll question or options",
    };

  const apiRoot = ctx.apiBaseUrl.replace(/\/api\/v1\/connector\/?$/, "");
  try {
    const res = await connectorFetch(
      `${apiRoot}/api/v1/conversations/${ctx.conversationId}/polls`,
      {
        method: "POST",
        headers: buildRequesterHeaders(ctx),
        bearerToken: ctx.bearerToken,
        body: {
          question,
          options,
          allowMultiple: Boolean(args.allowMultiple),
          isAnonymous: Boolean(args.isAnonymous),
        },
      },
    );
    if (res.ok) {
      return {
        ok: true,
        poll: await res.json().catch(() => ({})),
        question,
        options,
        summary: `Запущен опрос в чате встречи: «${question}» (${options.join(" / ")})`,
      };
    }
    if (![401, 403, 404, 405].includes(res.status)) {
      return {
        ok: false,
        summary: `Не удалось создать опрос (HTTP ${res.status})`,
        error: (await res.text().catch(() => "")).slice(0, 200),
      };
    }
  } catch {}

  const fb = await commsSendChatMessage(ctx, {
    content: [
      `📊 **Опрос: ${question}**`,
      ...options.map((o, i) => `${i + 1}. ${o}`),
      "",
      "_(Ответьте номером варианта в чате встречи)_",
    ].join("\n"),
  });
  return fb.ok
    ? {
        ok: true,
        fallbackToChat: true,
        question,
        options,
        summary: `Опубликовал опрос в чат встречи: «${question}» (${options.join(" / ")})`,
      }
    : fb;
}
