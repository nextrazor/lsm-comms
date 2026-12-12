import type * as T from "./types.js";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export class UploadAbortedError extends Error {
  constructor(message = "Загрузка файла отменена") {
    super(message);
    this.name = "UploadAbortedError";
  }
}

export function isLobbyWaitingResponse(res: T.JoinGuestResponse): res is T.LobbyWaitingResponse {
  return "waiting" in res && res.waiting === true;
}

export function buildAuthAssetUrl(
  baseUrl: string,
  assetPath: string,
  token: string,
  download = false,
): string {
  const base = baseUrl.replace(/\/+$/, "");
  const full = /^https?:\/\//i.test(assetPath) ? assetPath : `${base}${assetPath}`;
  return `${full}${full.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}${download ? "&download=1" : ""}`;
}

export function resolveLivekitUrlForDevice(serverUrl: string, rawLivekitUrl: string): string {
  try {
    const apiHost = new URL(serverUrl).hostname;
    const lk = new URL(rawLivekitUrl);
    if (
      (lk.hostname === "localhost" || lk.hostname === "127.0.0.1") &&
      apiHost !== "localhost" &&
      apiHost !== "127.0.0.1"
    ) {
      lk.hostname = apiHost;
      return lk.toString().replace(/\/$/, "");
    }
  } catch {
    /* keep original */
  }
  return rawLivekitUrl;
}

export function normalizeCalendarEvent(
  raw: T.CalendarEventDTO,
  meetingsById?: ReadonlyMap<string, T.MeetingSummary>,
): T.CalendarEventDTO {
  const meetingId = raw.meetingId || raw.meeting?.id || "";
  const meeting = raw.meeting ?? (meetingId ? meetingsById?.get(meetingId) : undefined);
  const effectiveTitle = raw.effectiveTitle || raw.title || meeting?.title || "Встреча";
  const startMs = Date.parse(raw.startAt);
  const endMs = Date.parse(raw.endAt);
  const fallbackDur =
    Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
      ? Math.max(1, Math.round((endMs - startMs) / 60_000))
      : 30;
  const effectiveDurationMinutes =
    typeof raw.effectiveDurationMinutes === "number" &&
    Number.isFinite(raw.effectiveDurationMinutes)
      ? raw.effectiveDurationMinutes
      : typeof raw.durationMinutes === "number" && Number.isFinite(raw.durationMinutes)
        ? raw.durationMinutes
        : (meeting?.durationMinutes ?? fallbackDur);
  const occurrenceId =
    raw.occurrenceId ||
    raw.eventId ||
    `${meetingId || "event"}-${raw.startAt || "0"}-${raw.occurrenceIndex ?? 0}`;
  return {
    ...raw,
    occurrenceId,
    meetingId,
    effectiveTitle,
    effectiveDurationMinutes,
    ...(meeting ? { meeting } : {}),
    eventId: raw.eventId ?? occurrenceId,
    title: raw.title ?? effectiveTitle,
    durationMinutes: raw.durationMinutes ?? effectiveDurationMinutes,
    status: meeting?.status ?? raw.status ?? "active",
    inviteSlug: raw.inviteSlug ?? meeting?.inviteSlug ?? null,
  };
}

export type QueryParamValue = string | number | boolean | null | undefined;

export function qs(params: Record<string, QueryParamValue>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "")
      sp.set(k, typeof v === "boolean" ? (v ? "true" : "false") : String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

interface TransportRequestOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}
interface XhrUploadOptions {
  timeoutMs?: number;
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
}

interface XhrLike {
  timeout: number;
  status: number;
  responseText: string;
  upload: {
    onprogress:
      | ((evt: { lengthComputable: boolean; loaded: number; total: number }) => void)
      | null;
  };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  ontimeout: (() => void) | null;
  onabort: (() => void) | null;
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body?: FormData): void;
  abort(): void;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_FORM_TIMEOUT_MS = 60_000;

function parseJsonBody(text: string): Record<string, unknown> {
  if (!text) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return { error: text };
  }
}

function toApiError(text: string, status: number): ApiError {
  const data = parseJsonBody(text);
  return new ApiError(
    typeof data.error === "string" && data.error ? data.error : `HTTP ${status}`,
    status || 500,
  );
}

function createTransport(getBaseUrl: () => string) {
  const base = () => getBaseUrl().replace(/\/+$/, "");

  async function request<R>(
    method: string,
    path: string,
    opts: TransportRequestOptions & { token?: string | null; body?: unknown } = {},
  ): Promise<R> {
    const isForm = typeof FormData !== "undefined" && opts.body instanceof FormData;
    const timeoutMs =
      opts.timeoutMs ?? (isForm ? DEFAULT_FORM_TIMEOUT_MS : DEFAULT_REQUEST_TIMEOUT_MS);
    const hasBody = opts.body !== undefined;
    const headers: Record<string, string> = {
      ...(hasBody && !isForm ? { "content-type": "application/json" } : {}),
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
      ...opts.headers,
    };
    let controller: AbortController | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let timedOut = false;
    let signal = opts.signal;
    let onExternalAbort: (() => void) | null = null;

    if (typeof timeoutMs === "number" && timeoutMs > 0) {
      controller = new AbortController();
      signal = controller.signal;
      if (opts.signal) {
        if (opts.signal.aborted) controller.abort();
        else {
          onExternalAbort = () => controller?.abort();
          opts.signal.addEventListener("abort", onExternalAbort, { once: true });
        }
      }
      timerId = setTimeout(() => {
        timedOut = true;
        controller?.abort();
      }, timeoutMs);
    }

    try {
      const res = await fetch(`${base()}${path}`, {
        method,
        headers,
        signal,
        body: isForm ? (opts.body as FormData) : hasBody ? JSON.stringify(opts.body) : undefined,
      });
      const text = await res.text();
      if (!res.ok) throw toApiError(text, res.status);
      return parseJsonBody(text) as R;
    } catch (err) {
      if (timedOut) throw new Error(`Request timeout (${timeoutMs}ms)`);
      throw err;
    } finally {
      if (timerId !== null) clearTimeout(timerId);
      if (opts.signal && onExternalAbort) opts.signal.removeEventListener("abort", onExternalAbort);
    }
  }

  const get = <R>(path: string, token?: string | null, opts?: TransportRequestOptions) =>
    request<R>("GET", path, { ...opts, token });
  const post = <R>(
    path: string,
    body?: unknown,
    token?: string | null,
    opts?: TransportRequestOptions,
  ) => request<R>("POST", path, { ...opts, body, token });
  const patch = <R>(
    path: string,
    body?: unknown,
    token?: string | null,
    opts?: TransportRequestOptions,
  ) => request<R>("PATCH", path, { ...opts, body, token });
  const put = <R>(
    path: string,
    body?: unknown,
    token?: string | null,
    opts?: TransportRequestOptions,
  ) => request<R>("PUT", path, { ...opts, body, token });
  const del = <R>(
    path: string,
    token?: string | null,
    body?: unknown,
    opts?: TransportRequestOptions,
  ) => request<R>("DELETE", path, { ...opts, body, token });
  const postForm = <R>(
    path: string,
    form: FormData,
    token?: string | null,
    opts?: TransportRequestOptions,
  ) => request<R>("POST", path, { ...opts, body: form, token });

  function xhrUpload<R>(
    path: string,
    form: FormData,
    token?: string | null,
    opts?: XhrUploadOptions,
  ): Promise<R> {
    if (opts?.signal?.aborted) return Promise.reject(new UploadAbortedError());
    const XhrCtor = (globalThis as { XMLHttpRequest?: new () => XhrLike }).XMLHttpRequest;
    if (!XhrCtor) {
      return postForm<R>(path, form, token, {
        timeoutMs: opts?.timeoutMs,
        signal: opts?.signal,
      }).then((d) => {
        opts?.onProgress?.(100);
        return d;
      });
    }
    return new Promise<R>((resolve, reject) => {
      const xhr = new XhrCtor();
      const onAbort = () => xhr.abort();
      const cleanup = () => opts?.signal?.removeEventListener("abort", onAbort);
      opts?.signal?.addEventListener("abort", onAbort, { once: true });
      xhr.open("POST", `${base()}${path}`);
      if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
      xhr.timeout = opts?.timeoutMs ?? 120_000;
      xhr.upload.onprogress = (e) => {
        if (opts?.onProgress && e.lengthComputable && e.total > 0)
          opts.onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
      };
      xhr.onload = () => {
        cleanup();
        if (xhr.status >= 200 && xhr.status < 300) {
          opts?.onProgress?.(100);
          resolve(parseJsonBody(xhr.responseText) as R);
        } else reject(toApiError(xhr.responseText, xhr.status));
      };
      xhr.onerror = () => {
        cleanup();
        reject(new Error("Ошибка сети при загрузке файла"));
      };
      xhr.ontimeout = () => {
        cleanup();
        reject(new Error("Превышено время ожидания загрузки файла"));
      };
      xhr.onabort = () => {
        cleanup();
        reject(new UploadAbortedError());
      };
      xhr.send(form);
    });
  }

  return { request, get, post, patch, put, del, postForm, xhrUpload, base };
}

function appendUploadFile(form: FormData, field: string, file: T.UploadFilePart): void {
  form.append(field, file as unknown as Blob);
}

function fileForm(file: T.UploadFilePart, fields?: Record<string, string | undefined>): FormData {
  const form = new FormData();
  if (fields) for (const [k, v] of Object.entries(fields)) if (v) form.append(k, v);
  appendUploadFile(form, "file", file);
  return form;
}

function buildAttachmentForm(
  fileOrFiles: T.UploadFilePart | T.UploadFilePart[],
  options?: T.UploadMessageAttachmentsOptions,
): FormData {
  const form = new FormData();
  if (options?.caption?.trim()) form.append("caption", options.caption.trim());
  if (options?.replyToId) form.append("replyToId", options.replyToId);
  if (options?.threadRootId) form.append("threadRootId", options.threadRootId);
  if (options?.isVoice) form.append("isVoice", "true");
  if (options?.durationSec !== undefined && Number.isFinite(options.durationSec))
    form.append("durationSec", String(Math.max(0, Math.round(options.durationSec))));
  if (options?.waveform?.length) form.append("waveform", JSON.stringify(options.waveform));
  for (const f of Array.isArray(fileOrFiles) ? fileOrFiles : [fileOrFiles])
    appendUploadFile(form, "file", f);
  return form;
}

const nonAll = (v?: string) => (v && v !== "all" ? v : undefined);

export function createLsmApi(getBaseUrl: () => string) {
  const t = createTransport(getBaseUrl);

  const uploadMessageAttachments = (
    token: string,
    conversationId: string,
    fileOrFiles: T.UploadFilePart | T.UploadFilePart[],
    options?: T.UploadMessageAttachmentsOptions | string,
  ): Promise<{
    message: T.ChatMessageDTO;
    attachment: T.AttachmentDTO;
    attachments?: T.AttachmentDTO[];
  }> => {
    const opts = typeof options === "string" ? { caption: options } : options;
    return t.xhrUpload(
      `/api/v1/conversations/${conversationId}/attachments`,
      buildAttachmentForm(fileOrFiles, opts),
      token,
      {
        timeoutMs: 120_000,
        onProgress: opts?.onProgress,
        signal: opts?.signal,
      },
    );
  };

  const stageMessageAttachment = (
    token: string,
    conversationId: string,
    file: T.UploadFilePart,
    options?: { onProgress?: (pct: number) => void; signal?: AbortSignal; threadRootId?: string },
  ) =>
    t.xhrUpload<{ staged: T.StagedAttachmentDTO }>(
      `/api/v1/conversations/${conversationId}/attachments/stage`,
      fileForm(file, { threadRootId: options?.threadRootId }),
      token,
      { timeoutMs: 180_000, onProgress: options?.onProgress, signal: options?.signal },
    );

  const listCalendarEvents = async (
    token: string,
    optsOrFrom:
      | string
      | { from: string; to: string; scope?: "mine" | "organized"; includeInstant?: boolean },
    toIso?: string,
  ) => {
    const opts =
      typeof optsOrFrom === "string"
        ? { from: optsOrFrom, to: toIso ?? "", includeInstant: true }
        : optsOrFrom;
    const res = await t.get<{
      from: string;
      to: string;
      events: T.CalendarEventDTO[];
      externalEvents?: T.ExchangeExternalEventDTO[];
      meetings?: T.MeetingSummary[];
    }>(
      `/api/v1/calendar/events${qs({ from: opts.from, to: opts.to, scope: opts.scope, includeInstant: opts.includeInstant })}`,
      token,
    );
    const meetings = res.meetings ?? [];
    const byId = new Map(meetings.map((m) => [m.id, m]));
    return {
      ...res,
      externalEvents: res.externalEvents ?? [],
      meetings,
      events: (res.events ?? []).map((ev) => normalizeCalendarEvent(ev, byId)),
    };
  };

  const getMeetingTranscriptExportUrl = (
    meetingId: string,
    format: T.TranscriptExportFormat = "md",
    query?: string,
  ) =>
    `${t.base()}/api/v1/meetings/${meetingId}/transcript/export${qs({ format, q: query?.trim() })}`;

  const pinMessage = (
    token: string,
    conversationId: string,
    messageId: string,
    pinned?: boolean,
    scope: T.PinScope = "all",
  ) =>
    t.post<{
      messageId: string;
      scope: T.PinScope;
      pinnedAt: string | null;
      personalPinnedAt: string | null;
    }>(
      `/api/v1/conversations/${conversationId}/messages/${messageId}/pin`,
      { ...(pinned !== undefined ? { pinned } : {}), scope },
      token,
    );

  const acceptCall = (token: string, callId: string) =>
    t.post<{
      session: T.JoinMeetingResponse;
      callKind?: "direct_call" | "meeting";
      isInvitedParticipant?: boolean;
    }>(`/api/v1/calls/${callId}/accept`, undefined, token);
  const declineCall = (token: string, callId: string) =>
    t.post<{ ok: boolean }>(`/api/v1/calls/${callId}/decline`, undefined, token);
  const endCall = (token: string, callId: string) =>
    t.post<{ ok: boolean }>(`/api/v1/calls/${callId}/end`, undefined, token);
  const getPublicMeeting = (slug: string) =>
    t.get<{ meeting: T.MeetingSlugInfoDTO }>(`/api/v1/meetings/slug/${encodeURIComponent(slug)}`);

  return {
    // Auth & Users
    getAuthProviders: () => t.get<{ local: boolean; oidc: boolean }>("/api/v1/auth/providers"),
    register: (body: { email: string; password: string; displayName: string }) =>
      t.post<{ token: string; user: T.PublicUser }>("/api/v1/auth/register", body),
    login: (body: { email: string; password: string }) =>
      t.post<{ token: string; user: T.PublicUser }>("/api/v1/auth/login", body),
    me: (token: string) => t.get<{ user: T.PublicUser }>("/api/v1/auth/me", token),
    getMyProfile: (token: string) =>
      t.get<{ user: T.PublicUser }>("/api/v1/users/me/profile", token),
    updateMyProfile: (token: string, body: T.UpdateProfileInput) =>
      t.patch<{ user: T.PublicUser }>("/api/v1/users/me/profile", body, token),
    uploadMyAvatar: (token: string, file: T.UploadFilePart) =>
      t.postForm<{ user: T.PublicUser }>("/api/v1/users/me/avatar", fileForm(file), token),
    deleteMyAvatar: (token: string) =>
      t.del<{ user: T.PublicUser }>("/api/v1/users/me/avatar", token),
    getUserProfile: (token: string, userId: string) =>
      t.get<{ user: T.PublicUser }>(`/api/v1/users/${userId}/profile`, token),
    listUsers: (token: string, options?: string | { q?: string; tag?: string }) => {
      const opts = typeof options === "string" ? { q: options } : options;
      return t.get<{ users: T.PublicUser[]; availableTags: string[] }>(
        `/api/v1/users${qs({ q: opts?.q?.trim(), tag: opts?.tag?.trim() })}`,
        token,
      );
    },
    updateUserTags: (token: string, userId: string, tags: string[]) =>
      t.patch<{ user: T.PublicUser }>(`/api/v1/users/${userId}/tags`, { tags }, token),
    resetUserPassword: (token: string, userId: string, newPassword: string) =>
      t.post<{ ok: boolean; user: T.PublicUser }>(
        `/api/v1/users/${userId}/reset-password`,
        { newPassword },
        token,
      ),
    getUsersPresence: (token: string, userIds?: string[]) =>
      t.get<{ presences: T.UserPresenceDTO[] }>(
        `/api/v1/users/presence${qs({ userIds: userIds?.length ? userIds.join(",") : undefined })}`,
        token,
      ),

    // Conversations & Folders
    listConversations: (token: string, type?: T.ConversationType) =>
      t.get<{ conversations: T.ConversationSummaryDTO[] }>(
        `/api/v1/conversations${qs({ type })}`,
        token,
      ),
    discoverChannels: (token: string) =>
      t.get<{ channels: T.ConversationSummaryDTO[] }>("/api/v1/conversations/discover", token),
    createDm: (token: string, targetUserId: string) =>
      t.post<{ conversation: T.ConversationSummaryDTO }>(
        "/api/v1/conversations/dm",
        { targetUserId },
        token,
      ),
    createExternalInvite: (token: string, label?: string) =>
      t.post<{ invite: T.ExternalInviteDTO }>(
        "/api/v1/conversations/external-invites",
        label ? { label } : {},
        token,
      ),
    getExternalInvite: (inviteToken: string) =>
      t.get<{
        valid: boolean;
        reason?: string;
        inviterName?: string;
        label?: string | null;
        expiresAt?: string;
      }>(`/api/v1/conversations/external-invites/${encodeURIComponent(inviteToken)}`),
    acceptExternalInvite: (
      inviteToken: string,
      body: { displayName: string; email: string; password: string },
    ) =>
      t.post<{ token: string; user: T.PublicUser; conversation: T.ConversationSummaryDTO }>(
        `/api/v1/conversations/external-invites/${encodeURIComponent(inviteToken)}/accept`,
        body,
      ),
    createGroup: (
      token: string,
      body: {
        title: string;
        description?: string;
        tags?: string[];
        memberIds?: string[];
        isExternalAllowed?: boolean;
      },
    ) =>
      t.post<{ conversation: T.ConversationSummaryDTO }>(
        "/api/v1/conversations/groups",
        body,
        token,
      ),
    createChannel: (
      token: string,
      body: {
        title: string;
        description?: string;
        tags?: string[];
        isBroadcast?: boolean;
        isPublic?: boolean;
        commentsEnabled?: boolean;
        memberIds?: string[];
      },
    ) =>
      t.post<{ conversation: T.ConversationSummaryDTO }>(
        "/api/v1/conversations/channels",
        body,
        token,
      ),
    joinPublicChannel: (token: string, conversationId: string) =>
      t.post<{ conversation: T.ConversationSummaryDTO }>(
        `/api/v1/conversations/${conversationId}/join`,
        undefined,
        token,
      ),
    updateConversation: (token: string, conversationId: string, body: T.UpdateConversationInput) =>
      t.patch<{ conversation: T.ConversationSummaryDTO }>(
        `/api/v1/conversations/${conversationId}`,
        body,
        token,
      ),
    uploadConversationAvatar: (token: string, conversationId: string, file: T.UploadFilePart) =>
      t.postForm<{ conversation: T.ConversationSummaryDTO }>(
        `/api/v1/conversations/${conversationId}/avatar`,
        fileForm(file),
        token,
      ),
    deleteConversationAvatar: (token: string, conversationId: string) =>
      t.del<{ conversation: T.ConversationSummaryDTO }>(
        `/api/v1/conversations/${conversationId}/avatar`,
        token,
      ),
    updateConversationPreferences: (
      token: string,
      conversationId: string,
      body: T.UpdateConversationPreferencesInput,
    ) =>
      t.patch<{
        ok: boolean;
        preferences: { mutedUntil: string | null; isArchived: boolean; markedUnread: boolean };
      }>(`/api/v1/conversations/${conversationId}/preferences`, body, token),
    listConversationMembers: (token: string, conversationId: string) =>
      t.get<{ members: T.ConversationMemberDTO[] }>(
        `/api/v1/conversations/${conversationId}/members`,
        token,
      ),
    addConversationMembers: (token: string, conversationId: string, userIds: string[]) =>
      t.post<{ members: T.ConversationMemberDTO[] }>(
        `/api/v1/conversations/${conversationId}/members`,
        { userIds },
        token,
      ),
    updateConversationMemberRole: (
      token: string,
      conversationId: string,
      userId: string,
      role: T.MemberRole,
    ) =>
      t.patch<{ ok: boolean }>(
        `/api/v1/conversations/${conversationId}/members/${userId}`,
        { role },
        token,
      ),
    muteConversationMember: (
      token: string,
      conversationId: string,
      userId: string,
      payload: T.MuteConversationMemberInput,
    ) =>
      t.patch<{ ok: boolean; chatMutedUntil: string | null }>(
        `/api/v1/conversations/${conversationId}/members/${userId}/mute`,
        payload,
        token,
      ),
    removeConversationMember: (token: string, conversationId: string, userId: string) =>
      t.del<{ ok: boolean }>(`/api/v1/conversations/${conversationId}/members/${userId}`, token),
    listChatFolders: (token: string) =>
      t.get<{ folders: T.ChatFolderDTO[]; totalChatsUnread?: number }>(
        "/api/v1/chat-folders",
        token,
      ),
    createChatFolder: (
      token: string,
      body: {
        name: string;
        icon?: T.ChatFolderIcon;
        includeTypes?: T.ChatFolderConversationType[];
        conversationIds?: string[];
      },
    ) =>
      t.post<{ folder: T.ChatFolderDTO; folders: T.ChatFolderDTO[] }>(
        "/api/v1/chat-folders",
        body,
        token,
      ),
    updateChatFolder: (
      token: string,
      folderId: string,
      body: {
        name?: string;
        icon?: T.ChatFolderIcon;
        position?: number;
        includeTypes?: T.ChatFolderConversationType[];
        conversationIds?: string[];
      },
    ) =>
      t.patch<{ folder: T.ChatFolderDTO | null; folders: T.ChatFolderDTO[] }>(
        `/api/v1/chat-folders/${folderId}`,
        body,
        token,
      ),
    deleteChatFolder: (token: string, folderId: string) =>
      t.del<{ ok: boolean; id: string; folders: T.ChatFolderDTO[] }>(
        `/api/v1/chat-folders/${folderId}`,
        token,
      ),
    setConversationFolders: (token: string, conversationId: string, folderIds: string[]) =>
      t.put<{ ok: boolean; folders: T.ChatFolderDTO[] }>(
        `/api/v1/conversations/${conversationId}/folders`,
        { folderIds },
        token,
      ),
    pinConversation: (token: string, conversationId: string, pinned: boolean) =>
      t.patch<{ ok: boolean; isPinned: boolean; pinOrder: number | null }>(
        `/api/v1/conversations/${conversationId}/pin`,
        { pinned },
        token,
      ),
    reorderPinnedConversations: (token: string, conversationIds: string[]) =>
      t.put<{ ok: boolean; orderedIds: string[] }>(
        "/api/v1/conversations/pinned-order",
        { conversationIds },
        token,
      ),
    markConversationRead: (token: string, conversationId: string) =>
      t.post<{ ok: boolean; lastReadAt: string }>(
        `/api/v1/conversations/${conversationId}/read`,
        undefined,
        token,
      ),

    // Messages, Attachments, Media Library, Polls & Scheduled
    listMessages: (
      token: string,
      conversationId: string,
      options?:
        | boolean
        | {
            q?: string;
            pinnedOnly?: boolean;
            before?: string;
            after?: string;
            limit?: number;
            threadRootId?: string;
            signal?: AbortSignal;
          },
    ) => {
      const opts = typeof options === "boolean" ? { pinnedOnly: options } : options;
      return t.get<{
        messages: T.ChatMessageDTO[];
        hasMore?: boolean;
        nextCursor?: string | null;
        rootMessage?: T.ChatMessageDTO | null;
      }>(
        `/api/v1/conversations/${conversationId}/messages${qs({ q: opts?.q?.trim(), pinnedOnly: opts?.pinnedOnly ? true : undefined, before: opts?.before, after: opts?.after, limit: opts?.limit, threadRootId: opts?.threadRootId })}`,
        token,
        { signal: opts?.signal },
      );
    },
    listMessagesAround: (
      token: string,
      conversationId: string,
      messageId: string,
      options?: { signal?: AbortSignal },
    ) =>
      t.get<T.MessagesAroundResponseDTO>(
        `/api/v1/conversations/${conversationId}/messages/around/${messageId}`,
        token,
        { signal: options?.signal },
      ),
    searchGlobalMessages: (
      token: string,
      options?: {
        q?: string;
        conversationId?: string;
        hasAttachment?: boolean;
        limit?: number;
        signal?: AbortSignal;
      },
    ) =>
      t.get<{ messages: T.GlobalSearchMessageDTO[] }>(
        `/api/v1/messages/search${qs({ q: options?.q?.trim(), conversationId: options?.conversationId, hasAttachment: options?.hasAttachment ? true : undefined, limit: options?.limit })}`,
        token,
        { signal: options?.signal },
      ),
    listConversationAttachments: (
      token: string,
      conversationId: string,
      options?: {
        kind?: "media" | "files" | "links";
        limit?: number;
        before?: string;
        signal?: AbortSignal;
      },
    ) =>
      t.get<T.ConversationAttachmentsResponseDTO>(
        `/api/v1/conversations/${conversationId}/attachments${qs({ kind: options?.kind, limit: options?.limit, before: options?.before })}`,
        token,
        { signal: options?.signal },
      ),
    sendMessage: (
      token: string,
      conversationId: string,
      contentOrBody:
        | string
        | { content: string; type?: T.MessageType; replyToId?: string; threadRootId?: string },
      options?: { type?: T.MessageType; replyToId?: string; threadRootId?: string },
    ) => {
      const payload =
        typeof contentOrBody === "string"
          ? {
              content: contentOrBody,
              ...(options?.type ? { type: options.type } : {}),
              ...(options?.replyToId ? { replyToId: options.replyToId } : {}),
              ...(options?.threadRootId ? { threadRootId: options.threadRootId } : {}),
            }
          : { type: "text" as const, ...contentOrBody };
      return t.post<{ message: T.ChatMessageDTO }>(
        `/api/v1/conversations/${conversationId}/messages`,
        payload,
        token,
      );
    },
    editMessage: (token: string, conversationId: string, messageId: string, content: string) =>
      t.patch<{ message: T.ChatMessageDTO }>(
        `/api/v1/conversations/${conversationId}/messages/${messageId}`,
        { content },
        token,
      ),
    deleteMessage: (token: string, conversationId: string, messageId: string) =>
      t.del<{ ok: boolean; messageId: string; deletedAt: string }>(
        `/api/v1/conversations/${conversationId}/messages/${messageId}`,
        token,
      ),
    cleanConversationMessages: (
      token: string,
      conversationId: string,
      payload: T.CleanMessagesInput,
    ) =>
      t.post<{ ok: boolean; deletedCount: number; messageIds: string[]; deletedAt: string }>(
        `/api/v1/conversations/${conversationId}/messages/clean`,
        payload,
        token,
      ),
    forwardMessages: (
      token: string,
      sourceConversationId: string,
      body: { messageIds: string[]; targetConversationIds: string[] },
    ) =>
      t.post<{ messages: T.ChatMessageDTO[] }>(
        `/api/v1/conversations/${sourceConversationId}/messages/forward`,
        body,
        token,
      ),
    uploadMessageAttachments,
    uploadAttachment: uploadMessageAttachments,
    uploadVoiceAttachment: (
      token: string,
      conversationId: string,
      file: T.UploadFilePart,
      options?: {
        durationSec?: number;
        waveform?: number[];
        replyToId?: string;
        threadRootId?: string;
      },
    ) => uploadMessageAttachments(token, conversationId, file, { ...options, isVoice: true }),
    stageMessageAttachment,
    stageAttachment: stageMessageAttachment,
    cancelStagedAttachment: (token: string, conversationId: string, stagedId: string) =>
      t.del<{ ok: boolean; deleted: boolean }>(
        `/api/v1/conversations/${conversationId}/attachments/stage/${stagedId}`,
        token,
      ),
    commitStagedAttachments: (
      token: string,
      conversationId: string,
      body: { stagedIds: string[]; caption?: string; replyToId?: string; threadRootId?: string },
      signal?: AbortSignal,
    ) =>
      t.post<{
        message: T.ChatMessageDTO;
        attachment: T.AttachmentDTO;
        attachments?: T.AttachmentDTO[];
      }>(`/api/v1/conversations/${conversationId}/attachments/commit`, body, token, { signal }),
    listMediaLibrary: (token: string) =>
      t.get<{ stickers: T.MediaLibraryItemDTO[]; gifs: T.MediaLibraryItemDTO[] }>(
        "/api/v1/media-library",
        token,
      ),
    uploadMediaLibraryItem: (
      token: string,
      kind: T.MediaLibraryKind,
      title: string,
      file: T.UploadFilePart,
      packName?: string,
    ) =>
      t.postForm<{ item: T.MediaLibraryItemDTO }>(
        "/api/v1/media-library",
        fileForm(file, { kind, title, packName }),
        token,
      ),
    createPoll: (
      token: string,
      conversationId: string,
      body: Omit<T.CreatePollInput, "allowMultiple" | "isAnonymous"> & {
        allowMultiple?: boolean;
        isAnonymous?: boolean;
      },
    ) =>
      t.post<{ message: T.ChatMessageDTO; poll: T.PollDTO | null }>(
        `/api/v1/conversations/${conversationId}/polls`,
        body,
        token,
      ),
    votePoll: (
      token: string,
      pollId: string,
      bodyOrOptionIds: T.VotePollInput | string[],
      mode?: "toggle" | "replace",
    ) =>
      t.post<{ poll: T.PollDTO | null }>(
        `/api/v1/polls/${pollId}/vote`,
        Array.isArray(bodyOrOptionIds)
          ? mode
            ? { optionIds: bodyOrOptionIds, mode }
            : { optionIds: bodyOrOptionIds }
          : bodyOrOptionIds,
        token,
      ),
    listScheduledMessages: (token: string, conversationId: string) =>
      t.get<{ scheduledMessages: T.ScheduledMessageDTO[] }>(
        `/api/v1/conversations/${conversationId}/scheduled-messages`,
        token,
      ),
    createScheduledMessage: (
      token: string,
      conversationId: string,
      body: { content: string; scheduledFor: string; type?: T.MessageType; replyToId?: string },
    ) =>
      t.post<{ scheduledMessage: T.ScheduledMessageDTO }>(
        `/api/v1/conversations/${conversationId}/scheduled-messages`,
        body,
        token,
      ),
    updateScheduledMessage: (
      token: string,
      conversationId: string,
      scheduledId: string,
      body: { content?: string; scheduledFor?: string },
    ) =>
      t.patch<{ scheduledMessage: T.ScheduledMessageDTO }>(
        `/api/v1/conversations/${conversationId}/scheduled-messages/${scheduledId}`,
        body,
        token,
      ),
    sendScheduledMessageNow: (token: string, conversationId: string, scheduledId: string) =>
      t.post<{ message: T.ChatMessageDTO }>(
        `/api/v1/conversations/${conversationId}/scheduled-messages/${scheduledId}/send-now`,
        undefined,
        token,
      ),
    deleteScheduledMessage: (token: string, conversationId: string, scheduledId: string) =>
      t.del<{ ok: boolean; id: string }>(
        `/api/v1/conversations/${conversationId}/scheduled-messages/${scheduledId}`,
        token,
      ),
    toggleReaction: (token: string, conversationId: string, messageId: string, emoji: string) =>
      t.post<{ messageId: string; reactions: T.ReactionSummaryDTO[] }>(
        `/api/v1/conversations/${conversationId}/messages/${messageId}/reactions`,
        { emoji },
        token,
      ),
    pinMessage,
    togglePinMessage: pinMessage,

    // Meetings, Calendar, Lobby, Recordings & Breakouts
    listMeetings: (
      token: string,
      opts?: { scope?: "mine" | "organized"; scheduledOnly?: boolean },
    ) =>
      t.get<{ meetings: T.MeetingSummary[] }>(
        `/api/v1/meetings${qs({ scope: opts?.scope, scheduledOnly: opts?.scheduledOnly ? true : undefined })}`,
        token,
      ),
    getMeeting: (token: string, meetingId: string) =>
      t.get<{ meeting: T.MeetingSummary }>(`/api/v1/meetings/${meetingId}`, token),
    createMeeting: (
      token: string,
      bodyOrTitle:
        | (Partial<T.CreateMeetingInput> & { title: string; ringParticipants?: boolean })
        | string,
      options?: { breakoutRoomsEnabled?: boolean },
    ) =>
      t.post<{ meeting: T.MeetingSummary }>(
        "/api/v1/meetings",
        typeof bodyOrTitle === "string"
          ? {
              title: bodyOrTitle,
              ...(options?.breakoutRoomsEnabled !== undefined
                ? { breakoutRoomsEnabled: options.breakoutRoomsEnabled }
                : {}),
            }
          : bodyOrTitle,
        token,
      ),
    createScheduledMeeting: (
      token: string,
      payload: Partial<T.CreateMeetingInput> & { title: string; ringParticipants?: boolean },
    ) => t.post<{ meeting: T.MeetingSummary }>("/api/v1/meetings", payload, token),
    updateMeeting: (token: string, meetingId: string, body: T.UpdateMeetingInput) =>
      t.patch<{
        meeting: T.MeetingSummary;
        exchangeSync?: { synced: boolean; skipped?: boolean; sendMode?: string; error?: string };
      }>(`/api/v1/meetings/${meetingId}`, body, token),
    updateMeetingOccurrence: (
      token: string,
      meetingId: string,
      body: T.UpdateMeetingOccurrenceInput,
    ) =>
      t.patch<{
        ok: boolean;
        override: unknown;
        exchangeSync?: { synced: boolean; sendMode?: string; error?: string };
      }>(`/api/v1/meetings/${meetingId}/occurrences`, body, token),
    cancelMeetingOccurrence: (
      token: string,
      meetingId: string,
      body: T.CancelMeetingOccurrenceInput,
    ) =>
      t.del<{ ok: boolean; exchangeSync?: { synced: boolean; sendMode?: string; error?: string } }>(
        `/api/v1/meetings/${meetingId}/occurrences`,
        token,
        body,
      ),
    deleteMeeting: (token: string, meetingId: string, notify?: T.ExchangeNotifyMode) =>
      t.del<{ ok: boolean; id: string }>(`/api/v1/meetings/${meetingId}${qs({ notify })}`, token),
    updateMeetingRsvp: (token: string, meetingId: string, status: T.MeetingRsvpStatus) =>
      t.patch<{ meeting: T.MeetingSummary }>(
        `/api/v1/meetings/${meetingId}/rsvp`,
        { status },
        token,
      ),
    listCalendarEvents,
    getCalendarEvents: listCalendarEvents,
    getCalendarAvailability: (
      token: string,
      body: Partial<T.CalendarAvailabilityQueryInput> & { from: string; to: string },
    ) => t.post<T.CalendarAvailabilityResponseDTO>("/api/v1/calendar/availability", body, token),
    generateAiMeetingDraft: (
      token: string,
      body: Partial<T.AiMeetingDraftRequestInput> & { prompt: string },
    ) => t.post<T.AiMeetingDraftResponseDTO>("/api/v1/calendar/ai-draft", body, token),
    getMeetingIcsUrl: (token: string, meetingId: string) =>
      `${t.base()}/api/v1/meetings/${meetingId}/ics${qs({ token })}`,
    getCalendarFeedToken: (token: string) =>
      t.get<{ feed: T.CalendarFeedInfoDTO }>("/api/v1/calendar/feed-token", token),
    rotateCalendarFeedToken: (token: string) =>
      t.post<{ feed: T.CalendarFeedInfoDTO }>(
        "/api/v1/calendar/feed-token/rotate",
        undefined,
        token,
      ),
    listTranscripts: (token: string, meetingId: string) =>
      t.get<{ transcripts: T.ChatMessageDTO[] }>(
        `/api/v1/meetings/${meetingId}/transcripts`,
        token,
      ),
    getPublicMeeting,
    getMeetingBySlug: getPublicMeeting,
    joinMeeting: (token: string, meetingId: string, opts?: { timeoutMs?: number }) =>
      t.post<T.JoinMeetingResponse>(`/api/v1/meetings/${meetingId}/join`, undefined, token, {
        timeoutMs: opts?.timeoutMs,
      }),
    rejoinMeetingAsGuest: (
      guestChatToken: string,
      meetingId: string,
      opts?: { timeoutMs?: number },
    ) =>
      t.post<T.JoinMeetingResponse>(
        `/api/v1/meetings/${meetingId}/rejoin-guest`,
        undefined,
        guestChatToken,
        { timeoutMs: opts?.timeoutMs ?? 10_000 },
      ),
    joinMeetingAsGuest: (slug: string, displayName: string) =>
      t.post<T.JoinGuestResponse>(`/api/v1/meetings/slug/${encodeURIComponent(slug)}/join-guest`, {
        displayName,
      }),
    listLobbyRequests: (token: string, meetingId: string) =>
      t.get<{ requests: T.LobbyRequestDTO[] }>(`/api/v1/meetings/${meetingId}/lobby`, token),
    admitLobbyRequest: (token: string, meetingId: string, requestId: string) =>
      t.post<{ ok: boolean; requestId: string }>(
        `/api/v1/meetings/${meetingId}/lobby/${requestId}/admit`,
        undefined,
        token,
      ),
    rejectLobbyRequest: (token: string, meetingId: string, requestId: string) =>
      t.post<{ ok: boolean }>(
        `/api/v1/meetings/${meetingId}/lobby/${requestId}/reject`,
        undefined,
        token,
      ),
    getLobbyStatus: (slug: string, requestId: string, waitingToken: string) =>
      t.get<
        | { status: "waiting" }
        | { status: "rejected"; reason: string }
        | { status: "admitted"; session: T.JoinMeetingResponse }
      >(
        `/api/v1/meetings/slug/${encodeURIComponent(slug)}/lobby/${encodeURIComponent(requestId)}/status${qs({ waitingToken })}`,
      ),
    listRecordings: (token: string, meetingId: string) =>
      t.get<{ recordings: T.RecordingDTO[] }>(`/api/v1/meetings/${meetingId}/recordings`, token),
    moderateMeeting: (token: string, meetingId: string, body: T.ModerateMeetingInput) =>
      t.post<{ ok: boolean; mutedCount?: number; volumePercent?: number }>(
        `/api/v1/meetings/${meetingId}/moderate`,
        body,
        token,
      ),
    updateMeetingParticipantRole: (
      token: string,
      meetingId: string,
      userId: string,
      role: "moderator" | "participant",
    ) =>
      t.patch<{ ok: boolean; participants: T.MeetingParticipantDTO[] }>(
        `/api/v1/meetings/${meetingId}/participants/${userId}/role`,
        { role },
        token,
      ),
    startRecording: (
      token: string,
      meetingId: string,
      mode?: T.RecordingMode,
      layout?: T.RecordingLayout,
    ) =>
      t.post<{ recording: { id: string; mode: T.RecordingMode; layout?: T.RecordingLayout } }>(
        `/api/v1/meetings/${meetingId}/recording/start`,
        { ...(mode ? { mode } : {}), ...(layout ? { layout } : {}) },
        token,
      ),
    updateRecordingLayout: (token: string, meetingId: string, layout: T.RecordingLayout) =>
      t.patch<{ ok: boolean; recordingId: string; layout: T.RecordingLayout }>(
        `/api/v1/meetings/${meetingId}/recording/layout`,
        { layout },
        token,
      ),
    stopRecording: (token: string, meetingId: string) =>
      t.post<{ ok: boolean }>(`/api/v1/meetings/${meetingId}/recording/stop`, undefined, token),
    endMeeting: (token: string, meetingId: string) =>
      t.post<{ ok: boolean; status: "ended"; endedAt: string; webhooksDispatched: number }>(
        `/api/v1/meetings/${meetingId}/end`,
        undefined,
        token,
      ),

    // Breakout Rooms
    getBreakouts: (token: string, meetingId: string) =>
      t.get<T.BreakoutSessionStateDTO>(`/api/v1/meetings/${meetingId}/breakouts`, token),
    setBreakoutRoomsEnabled: (token: string, meetingId: string, enabled: boolean) =>
      t.patch<{ breakoutRoomsEnabled: boolean; state: T.BreakoutSessionStateDTO }>(
        `/api/v1/meetings/${meetingId}/breakouts/enabled`,
        { enabled },
        token,
      ),
    createBreakoutSession: (
      token: string,
      meetingId: string,
      body: Partial<T.CreateBreakoutSessionInput> = {},
    ) => t.post<T.BreakoutSessionStateDTO>(`/api/v1/meetings/${meetingId}/breakouts`, body, token),
    updateBreakoutOptions: (token: string, meetingId: string, body: T.UpdateBreakoutOptionsInput) =>
      t.patch<T.BreakoutSessionStateDTO>(
        `/api/v1/meetings/${meetingId}/breakouts/options`,
        body,
        token,
      ),
    addBreakoutRoom: (token: string, meetingId: string, body?: T.AddBreakoutRoomInput | string) =>
      t.post<T.BreakoutSessionStateDTO>(
        `/api/v1/meetings/${meetingId}/breakouts/rooms`,
        typeof body === "string" ? (body.trim() ? { name: body.trim() } : {}) : (body ?? {}),
        token,
      ),
    renameBreakoutRoom: (
      token: string,
      meetingId: string,
      roomId: string,
      body: T.RenameBreakoutRoomInput | string,
    ) =>
      t.patch<T.BreakoutSessionStateDTO>(
        `/api/v1/meetings/${meetingId}/breakouts/rooms/${roomId}`,
        typeof body === "string" ? { name: body } : body,
        token,
      ),
    deleteBreakoutRoom: (token: string, meetingId: string, roomId: string) =>
      t.del<T.BreakoutSessionStateDTO>(
        `/api/v1/meetings/${meetingId}/breakouts/rooms/${roomId}`,
        token,
      ),
    assignBreakoutParticipants: (
      token: string,
      meetingId: string,
      body: T.AssignBreakoutParticipantsInput | T.AssignBreakoutParticipantsInput["assignments"],
    ) =>
      t.post<T.BreakoutSessionStateDTO>(
        `/api/v1/meetings/${meetingId}/breakouts/assign`,
        Array.isArray(body) ? { assignments: body } : body,
        token,
      ),
    autoAssignBreakout: (
      token: string,
      meetingId: string,
      body?: Partial<T.AutoAssignBreakoutInput>,
    ) =>
      t.post<T.BreakoutSessionStateDTO>(
        `/api/v1/meetings/${meetingId}/breakouts/auto-assign`,
        body ?? {},
        token,
      ),
    openBreakoutSession: (token: string, meetingId: string) =>
      t.post<T.BreakoutSessionStateDTO>(
        `/api/v1/meetings/${meetingId}/breakouts/open`,
        undefined,
        token,
      ),
    closeBreakoutSession: (
      token: string,
      meetingId: string,
      body?: Partial<T.CloseBreakoutSessionInput>,
    ) =>
      t.post<T.BreakoutSessionStateDTO>(
        `/api/v1/meetings/${meetingId}/breakouts/close`,
        body ?? {},
        token,
      ),
    joinBreakoutRoom: (token: string, meetingId: string, roomId: string | null) =>
      t.post<T.BreakoutJoinTokenResponse>(
        `/api/v1/meetings/${meetingId}/breakouts/join`,
        { roomId },
        token,
      ),
    broadcastBreakout: (
      token: string,
      meetingId: string,
      body: T.BroadcastBreakoutInput | string,
    ) =>
      t.post<{ broadcast: T.BreakoutBroadcastDTO; state: T.BreakoutSessionStateDTO }>(
        `/api/v1/meetings/${meetingId}/breakouts/broadcast`,
        typeof body === "string" ? { message: body } : body,
        token,
      ),
    requestBreakoutHelp: (token: string, meetingId: string, roomId?: string) =>
      t.post<{ request: T.BreakoutHelpRequestDTO }>(
        `/api/v1/meetings/${meetingId}/breakouts/help`,
        roomId ? { roomId } : {},
        token,
      ),
    resolveBreakoutHelp: (token: string, meetingId: string, requestId: string) =>
      t.post<{ ok: boolean; requestId: string; roomId: string }>(
        `/api/v1/meetings/${meetingId}/breakouts/help/${requestId}/resolve`,
        undefined,
        token,
      ),

    // Direct Calls & Call Invites
    startDirectCall: (token: string, conversationId: string, withVideo = true) =>
      t.post<{ call: T.DirectCallDTO; session: T.JoinMeetingResponse }>(
        `/api/v1/conversations/${conversationId}/call`,
        { withVideo },
        token,
      ),
    acceptCall,
    acceptDirectCall: acceptCall,
    rejoinDirectCall: (token: string, callId: string, opts?: { timeoutMs?: number }) =>
      t.post<{ session: T.JoinMeetingResponse; status: "ringing" | "active" | "ended" }>(
        `/api/v1/calls/${callId}/rejoin`,
        undefined,
        token,
        { timeoutMs: opts?.timeoutMs ?? 10_000 },
      ),
    declineCall,
    declineDirectCall: declineCall,
    endCall,
    endDirectCall: endCall,
    inviteToCall: (token: string, callId: string, userIds: string[], withVideo = true) =>
      t.post<{ invites: T.CallInviteDTO[] }>(
        `/api/v1/calls/${callId}/invite`,
        { userIds, withVideo },
        token,
      ),
    listCallInvites: (token: string, callId: string) =>
      t.get<{ invites: T.CallInviteDTO[] }>(`/api/v1/calls/${callId}/invites`, token),
    cancelCallInvite: (token: string, callId: string, inviteId: string) =>
      t.post<{ ok: boolean; invite: T.CallInviteDTO | null }>(
        `/api/v1/calls/${callId}/invites/${inviteId}/cancel`,
        undefined,
        token,
      ),
    listActiveCalls: (token: string) =>
      t.get<{ incomingCalls: T.DirectCallDTO[] }>("/api/v1/calls/active", token),

    // Exchange (EWS) & Mail
    getExchangeAccount: (token: string) =>
      t.get<{ account: T.ExchangeAccountDTO | null }>("/api/v1/exchange/account", token),
    testExchangeConnection: (token: string, body: T.ConnectExchangeInput) =>
      t.post<{ ok: true; calendarDisplayName: string; inboxUnreadCount: number }>(
        "/api/v1/exchange/test",
        body,
        token,
      ),
    saveExchangeAccount: (token: string, body: T.ConnectExchangeInput) =>
      t.put<{
        account: T.ExchangeAccountDTO;
        calendarSync: { importedCount: number; skippedDuplicates: number } | null;
        mailSync: { inboxCount: number; sentCount: number } | null;
      }>("/api/v1/exchange/account", body, token),
    disconnectExchangeAccount: (token: string) =>
      t.del<{ ok: boolean }>("/api/v1/exchange/account", token),
    syncExchangeCalendar: (token: string) =>
      t.post<{ ok: boolean; importedCount: number; skippedDuplicates: number }>(
        "/api/v1/exchange/sync-calendar",
        undefined,
        token,
      ),
    syncExchangeMail: (token: string) =>
      t.post<{ ok: boolean; inboxCount: number; sentCount: number }>(
        "/api/v1/exchange/sync-mail",
        undefined,
        token,
      ),
    syncMeetingToExchange: (token: string, meetingId: string) =>
      t.post<{ ok: boolean; ewsItemId?: string }>(
        `/api/v1/meetings/${meetingId}/sync-exchange`,
        undefined,
        token,
      ),
    searchExchangeContacts: (token: string, query?: string, limit = 25) =>
      t.get<{
        exchangeConnected: boolean;
        contacts: T.ExchangeContactDTO[];
        warning: string | null;
      }>(`/api/v1/exchange/contacts${qs({ q: query?.trim(), limit })}`, token),
    updateExchangeMailSettings: (token: string, body: Partial<T.ExchangeMailSettingsDTO>) =>
      t.patch<{ mailSettings: T.ExchangeMailSettingsDTO; account: T.ExchangeAccountDTO }>(
        "/api/v1/exchange/mail/settings",
        body,
        token,
      ),
    listExchangeMailFolders: (token: string) =>
      t.get<{ folders: T.ExchangeMailFolderDTO[] }>("/api/v1/exchange/mail/folders", token),
    createExchangeMailFolder: (token: string, name: string) =>
      t.post<{ folder: T.ExchangeMailFolderDTO }>("/api/v1/exchange/mail/folders", { name }, token),
    renameExchangeMailFolder: (token: string, folderKey: string, name: string) =>
      t.patch<{ folder: T.ExchangeMailFolderDTO }>(
        `/api/v1/exchange/mail/folders/${encodeURIComponent(folderKey)}`,
        { name },
        token,
      ),
    deleteExchangeMailFolder: (token: string, folderKey: string) =>
      t.del<{ ok: boolean }>(
        `/api/v1/exchange/mail/folders/${encodeURIComponent(folderKey)}`,
        token,
      ),
    listExchangeMail: (token: string, opts?: { folder?: T.ExchangeMailFolder; q?: string }) =>
      t.get<{
        folder: T.ExchangeMailFolder;
        unreadInboxCount: number;
        messages: T.ExchangeMailMessageDTO[];
      }>(`/api/v1/exchange/mail${qs({ folder: opts?.folder, q: opts?.q?.trim() })}`, token),
    getExchangeMailThread: (token: string, opts: { threadKey?: string; conversationId?: string }) =>
      t.get<{ threadKey: string; messages: T.ExchangeMailMessageDTO[] }>(
        `/api/v1/exchange/mail/thread${qs({ threadKey: opts.threadKey, conversationId: opts.conversationId })}`,
        token,
      ),
    getExchangeMailMessage: (token: string, messageId: string) =>
      t.get<{ message: T.ExchangeMailMessageDTO }>(`/api/v1/exchange/mail/${messageId}`, token),
    markExchangeMailRead: (token: string, messageId: string, isRead: boolean) =>
      t.patch<{ message: T.ExchangeMailMessageDTO }>(
        `/api/v1/exchange/mail/${messageId}/read`,
        { isRead },
        token,
      ),
    moveExchangeMailMessage: (
      token: string,
      messageId: string,
      targetFolder: T.ExchangeMailFolder,
    ) =>
      t.post<{ message: T.ExchangeMailMessageDTO }>(
        `/api/v1/exchange/mail/${messageId}/move`,
        { targetFolder },
        token,
      ),
    deleteExchangeMailMessage: (token: string, messageId: string) =>
      t.del<{ ok: boolean; hardDeleted: boolean }>(`/api/v1/exchange/mail/${messageId}`, token),
    sendExchangeMail: (token: string, body: T.SendExchangeMailInput) =>
      t.post<{ ok: boolean; message: T.ExchangeMailMessageDTO | null }>(
        "/api/v1/exchange/mail/send",
        body,
        token,
      ),

    // Push, Device Tokens & Notifications
    getPushVapidConfig: () => t.get<T.PushPublicConfigDTO>("/api/v1/push/vapid-public-key"),
    listPushSubscriptions: (token: string) =>
      t.get<{ subscriptions: T.PushSubscriptionDTO[] }>("/api/v1/push/subscriptions", token),
    upsertPushSubscription: (token: string, body: T.UpsertPushSubscriptionInput) =>
      t.post<{ subscription: T.PushSubscriptionDTO }>("/api/v1/push/subscriptions", body, token),
    updatePushSubscription: (token: string, id: string, body: T.UpdatePushPreferencesInput) =>
      t.patch<{ subscription: T.PushSubscriptionDTO }>(
        `/api/v1/push/subscriptions/${id}`,
        body,
        token,
      ),
    deletePushSubscription: (token: string, body: { id?: string; endpoint?: string }) =>
      t.del<{ ok: boolean }>("/api/v1/push/subscriptions", token, body),
    sendTestPush: (token: string) =>
      t.post<{
        ok: boolean;
        result: { attempted: number; delivered: number; failed: number; removed: number };
      }>("/api/v1/push/test", undefined, token),
    listDeviceTokens: (token: string) =>
      t.get<{ devices: T.DeviceTokenDTO[] }>("/api/v1/devices/token", token),
    registerDeviceToken: async (
      token: string,
      payload: T.RegisterDeviceTokenInput,
    ): Promise<boolean> => {
      try {
        await t.post<{ device: T.DeviceTokenDTO }>("/api/v1/devices/token", payload, token);
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return false;
        throw err;
      }
    },
    deleteDeviceToken: (token: string, body: T.DeleteDeviceTokenInput) =>
      t.del<{ ok: boolean }>("/api/v1/devices/token", token, body),
    getNotifications: (token: string) =>
      t.get<T.NotificationsListResponseDTO>("/api/v1/notifications", token),
    markNotificationsRead: (token: string, body: T.MarkNotificationsReadInput) =>
      t.post<{ ok: boolean; unreadCount: number }>("/api/v1/notifications/read", body, token),

    // Admin Panel & Client Releases
    getAdminOverview: (token: string) =>
      t.get<{ overview: T.AdminOverviewDTO }>("/api/v1/admin/overview", token),
    listAdminUsers: (token: string, params?: { q?: string; role?: string; blocked?: string }) =>
      t.get<{ users: T.AdminUserDTO[] }>(
        `/api/v1/admin/users${qs({ q: params?.q?.trim(), role: nonAll(params?.role), blocked: nonAll(params?.blocked) })}`,
        token,
      ),
    updateAdminUser: (token: string, userId: string, body: T.AdminUpdateUserInput) =>
      t.patch<{ user: T.AdminUserDTO }>(`/api/v1/admin/users/${userId}`, body, token),
    getAdminSettings: (token: string) =>
      t.get<{ settings: T.SystemSettingsDTO }>("/api/v1/admin/settings", token),
    updateAdminSettings: (token: string, body: T.UpdateSystemSettingsInput) =>
      t.patch<{ settings: T.SystemSettingsDTO }>("/api/v1/admin/settings", body, token),
    listAuditLogs: (
      token: string,
      params?: { action?: string; q?: string; limit?: number; offset?: number },
    ) =>
      t.get<{ logs: T.AuditLogDTO[]; total: number; limit: number; offset: number }>(
        `/api/v1/admin/audit-logs${qs({ action: nonAll(params?.action), q: params?.q?.trim(), limit: params?.limit, offset: params?.offset })}`,
        token,
      ),
    listAdminAgents: (token: string) =>
      t.get<{ agents: T.AdminAgentDTO[] }>("/api/v1/admin/agents", token),
    registerAdminAgent: (token: string, body: T.RegisterAgentInput) =>
      t.post<{ agent: T.AdminAgentDTO }>("/api/v1/agents", body, token),
    updateAdminAgent: (token: string, agentId: string, body: T.AdminUpdateAgentInput) =>
      t.patch<{ agent: T.AdminAgentDTO }>(`/api/v1/admin/agents/${agentId}`, body, token),
    deleteAdminAgent: (token: string, agentId: string) =>
      t.del<{ ok: boolean }>(`/api/v1/admin/agents/${agentId}`, token),
    listAdminWebhooks: (
      token: string,
      params?: { status?: string; event?: string; limit?: number },
    ) =>
      t.get<{ deliveries: T.WebhookDeliveryDTO[] }>(
        `/api/v1/admin/webhooks${qs({ status: nonAll(params?.status), event: nonAll(params?.event), limit: params?.limit })}`,
        token,
      ),
    retryAdminWebhook: (token: string, deliveryId: string) =>
      t.post<{ ok: boolean; status: number; error?: string }>(
        `/api/v1/admin/webhooks/${deliveryId}/retry`,
        undefined,
        token,
      ),
    getLatestClientReleases: (channel: T.ClientReleaseChannel = "stable") =>
      t.get<T.LatestClientReleasesDTO>(`/api/v1/updates/latest${qs({ channel })}`),
    listAdminReleases: (token: string) =>
      t.get<{ releases: T.ClientReleaseDTO[] }>("/api/v1/admin/releases", token),
    uploadAdminRelease: (
      token: string,
      formData: FormData,
      onProgress?: (percent: number) => void,
    ) =>
      t.xhrUpload<{ release: T.ClientReleaseDTO }>("/api/v1/admin/releases", formData, token, {
        onProgress,
      }),
    updateAdminRelease: (token: string, releaseId: string, body: T.UpdateClientReleaseInput) =>
      t.patch<{ release: T.ClientReleaseDTO }>(`/api/v1/admin/releases/${releaseId}`, body, token),
    deleteAdminRelease: (token: string, releaseId: string) =>
      t.del<{ ok: boolean }>(`/api/v1/admin/releases/${releaseId}`, token),

    // AI Agent «Плюшкин», STT/TTS, Insights & Admin Config
    listAgents: (token: string) =>
      t.get<{ agents: T.RegisteredAgentDTO[] }>("/api/v1/agents", token),
    inviteAgent: (token: string, meetingId: string, agentId: string, mode?: T.AgentMode) =>
      t.post<{ session: { id: string } }>(
        `/api/v1/meetings/${meetingId}/agents/${agentId}/invite`,
        { mode },
        token,
      ),
    disconnectAgent: (token: string, meetingId: string, sessionId: string) =>
      t.del<{ ok: boolean }>(`/api/v1/meetings/${meetingId}/agents/${sessionId}`, token),
    getAiClientSettings: () => t.get<T.AiClientSettingsDTO>("/api/v1/ai/client-settings"),
    submitTranscriptUtterance: (
      token: string,
      meetingId: string,
      body: Partial<T.SubmitTranscriptUtteranceInput> & { text: string },
    ) =>
      t.post<{ utterance: T.TranscriptUtteranceDTO }>(
        `/api/v1/meetings/${meetingId}/transcript/utterances`,
        body,
        token,
      ),
    submitTranscriptAudioChunk: (
      token: string,
      meetingId: string,
      body: Partial<T.SubmitTranscriptAudioChunkInput> & { audioBase64: string },
    ) =>
      t.post<{
        utterance: T.TranscriptUtteranceDTO | null;
        ignored?: boolean;
        engine?: string;
        model?: string;
        latencyMs?: number;
      }>(`/api/v1/meetings/${meetingId}/transcript/audio-chunk`, body, token, {
        timeoutMs: 45_000,
      }),
    getMeetingTranscript: (token: string, meetingId: string) =>
      t.get<{
        segments: T.TranscriptUtteranceDTO[];
        latestHeartbeat: T.AgentHeartbeatEventDTO | null;
        toolLogs: T.AgentToolExecutionDTO[];
      }>(`/api/v1/meetings/${meetingId}/transcript`, token),
    getMeetingInsights: (token: string, meetingId: string) =>
      t.get<T.MeetingInsightsResponseDTO>(`/api/v1/meetings/${meetingId}/insights`, token),
    toggleMeetingActionItem: (
      token: string,
      meetingId: string,
      itemId: string,
      status: T.MeetingActionItemStatus,
    ) =>
      t.patch<{
        ok: boolean;
        actionItem: T.MeetingActionItemDTO;
        insights: T.MeetingAiInsightsDTO;
      }>(
        `/api/v1/meetings/${meetingId}/insights/action-items/${encodeURIComponent(itemId)}`,
        { status },
        token,
      ),
    createJiraFromActionItem: (
      token: string,
      meetingId: string,
      itemId: string,
      body?: T.CreateJiraFromActionItemInput,
    ) =>
      t.post<{
        ok: boolean;
        alreadyCreated?: boolean;
        jiraKey: string | null;
        jiraUrl: string | null;
        actionItem: T.MeetingActionItemDTO;
        insights: T.MeetingAiInsightsDTO;
      }>(
        `/api/v1/meetings/${meetingId}/insights/action-items/${encodeURIComponent(itemId)}/jira`,
        body ?? {},
        token,
        { timeoutMs: 25_000 },
      ),
    getMeetingTranscriptExportUrl,
    downloadMeetingTranscriptExport: async (
      token: string,
      meetingId: string,
      format: T.TranscriptExportFormat = "md",
      query?: string,
    ): Promise<{ blob: Blob; filename: string }> => {
      const res = await fetch(getMeetingTranscriptExportUrl(meetingId, format, query), {
        headers: { authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw toApiError(await res.text(), res.status);
      const disp = res.headers.get("content-disposition") ?? "";
      let filename = `transcript-${meetingId.slice(0, 8)}.${format}`;
      const utf = disp.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
      const plain = disp.match(/filename="([^"]+)"/i)?.[1];
      if (utf) {
        try {
          filename = decodeURIComponent(utf);
        } catch {
          filename = utf;
        }
      } else if (plain) filename = plain;
      return { blob: await res.blob(), filename };
    },
    requestPlushkinCatchUp: (token: string, meetingId: string, sinceMinutes?: number) =>
      t.post<T.MeetingCatchUpResponseDTO>(
        `/api/v1/meetings/${meetingId}/agent/catch-up`,
        sinceMinutes !== undefined ? { sinceMinutes } : {},
        token,
        { timeoutMs: 25_000 },
      ),
    updateAgentFloor: (token: string, meetingId: string, body: T.RoomFloorUpdateInput) =>
      t.post<{ ok: boolean }>(`/api/v1/meetings/${meetingId}/agent/floor`, body, token),
    stopAgentSpeech: (token: string, meetingId: string) =>
      t.post<{ ok: boolean }>(`/api/v1/meetings/${meetingId}/agent/stop-speech`, undefined, token),
    switchAgentMode: (token: string, meetingId: string, mode: T.AgentMode) =>
      t.post<{ ok: boolean; mode: T.AgentMode }>(
        `/api/v1/meetings/${meetingId}/agent/mode`,
        { mode },
        token,
      ),
    getAdminAiConfig: (token: string) =>
      t.get<{ config: T.AiAgentPublicConfigDTO; oauthPresets: T.OAuthPresetDTO[] }>(
        "/api/v1/admin/ai-config",
        token,
      ),
    updateAdminAiConfig: (token: string, body: T.UpdateAiAgentConfigInput) =>
      t.put<{ config: T.AiAgentPublicConfigDTO }>("/api/v1/admin/ai-config", body, token),
    testAdminAiLlm: (token: string, body?: Record<string, unknown>) =>
      t.post<{ ok: boolean; provider?: string; model?: string; detail?: string; error?: string }>(
        "/api/v1/admin/ai-config/test-llm",
        body ?? {},
        token,
      ),
    testAdminAiTts: (token: string, body?: Record<string, unknown>) =>
      t.post<{
        ok: boolean;
        ttsEngine?: string;
        voiceUsed?: string;
        voice?: string;
        latencyMs?: number;
        spokenText?: string;
        audioBase64?: string | null;
        audioMimeType?: string | null;
        error?: string;
      }>("/api/v1/admin/ai-config/test-tts", body ?? {}, token),
    testAdminAiStt: (token: string, body?: Record<string, unknown>) =>
      t.post<{
        ok: boolean;
        engine?: string;
        model?: string;
        latencyMs?: number;
        detail?: string;
        error?: string;
      }>("/api/v1/admin/ai-config/test-stt", body ?? {}, token),
    testAdminAiWeb: (token: string, body?: Record<string, unknown>) =>
      t.post<{
        ok: boolean;
        provider?: string;
        latencyMs?: number;
        resultsCount?: number;
        detail?: string;
        error?: string;
      }>("/api/v1/admin/ai-config/test-web", body ?? {}, token),
    fetchModelProxyModels: (token: string, apiKey?: string) =>
      t.post<{
        ok: boolean;
        models: Array<{ id: string; name: string; provider: string }>;
        source: string;
      }>("/api/v1/admin/ai-config/modelproxy/models", apiKey ? { apiKey } : {}, token),
    testAdminAiJira: (token: string, body?: Record<string, unknown>) =>
      t.post<{
        ok: boolean;
        deployment?: string;
        account?: string;
        detail?: string;
        error?: string;
      }>("/api/v1/admin/ai-config/test-jira", body ?? {}, token),
    testAdminAiConfluence: (token: string, body?: Record<string, unknown>) =>
      t.post<{ ok: boolean; deployment?: string; detail?: string; error?: string }>(
        "/api/v1/admin/ai-config/test-confluence",
        body ?? {},
        token,
      ),
    startAdminAiOAuth: (token: string) =>
      t.post<{ authorizeUrl: string; state: string; redirectUri: string }>(
        "/api/v1/admin/ai-config/oauth/start",
        undefined,
        token,
      ),
    exchangeAdminAiOAuth: (token: string, body: T.OAuthExchangeInput) =>
      t.post<{ ok: boolean; config: T.AiAgentPublicConfigDTO }>(
        "/api/v1/admin/ai-config/oauth/exchange",
        body,
        token,
      ),
    disconnectAdminAiOAuth: (token: string) =>
      t.post<{ ok: boolean; config: T.AiAgentPublicConfigDTO }>(
        "/api/v1/admin/ai-config/oauth/disconnect",
        undefined,
        token,
      ),
    getAdminAiToolLogs: (token: string) =>
      t.get<{ logs: T.AgentToolExecutionDTO[] }>("/api/v1/admin/ai-config/tool-logs", token),
    getAdminAiUsageStats: (token: string, range: T.AiUsageRange = "7d") =>
      t.get<{ stats: T.AiAgentUsageStatsDTO }>(
        `/api/v1/admin/ai-config/usage-stats${qs({ range })}`,
        token,
      ),
    clearAdminAiUsageStats: (token: string) =>
      t.del<{ ok: boolean; deletedCount: number }>("/api/v1/admin/ai-config/usage-stats", token),
    getAdminAiPool: (token: string) =>
      t.get<{ pool: T.AgentPoolStatusDTO }>("/api/v1/admin/ai-config/pool", token),
    scaleAdminAiPool: (token: string, body: T.ScaleAgentPoolInput | "scale_up" | "scale_down") =>
      t.post<{ ok: boolean; pool: T.AgentPoolStatusDTO }>(
        "/api/v1/admin/ai-config/pool/scale",
        typeof body === "string" ? { action: body } : body,
        token,
      ),
  };
}

export type LsmApi = ReturnType<typeof createLsmApi>;
