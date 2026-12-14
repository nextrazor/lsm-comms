import type {
  AiMessageFeedback,
  AiMessageMetaDTO,
  PlushkinRefinementKind,
  PlushkinResponseMode,
  PlushkinUserPreferencesDTO,
} from "./plushkin.js";
import { createReleaseChannelsApiMethods } from "./release-channels-api.js";
import type * as T from "./types.js";

export interface PlushkinApiTransport {
  get: <R>(path: string, token?: string | null) => Promise<R>;
  post: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  patch: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  del: <R>(path: string, token?: string | null) => Promise<R>;
}

export function createPlushkinApiMethods(t: PlushkinApiTransport) {
  return {
    openPlushkinChat: (token: string) =>
      t.post<{ conversation: T.ConversationSummaryDTO; botUser: T.PublicUser }>(
        "/api/v1/plushkin/chat",
        {},
        token,
      ),
    listPlushkinThreads: (token: string) =>
      t.get<{ threads: T.ConversationSummaryDTO[]; botUser: T.PublicUser }>(
        "/api/v1/plushkin/threads",
        token,
      ),
    createPlushkinThread: (token: string, title?: string) =>
      t.post<{ conversation: T.ConversationSummaryDTO; botUser: T.PublicUser }>(
        "/api/v1/plushkin/threads",
        title ? { title } : {},
        token,
      ),
    renamePlushkinThread: (token: string, conversationId: string, title: string) =>
      t.patch<{ ok: boolean; conversation: T.ConversationSummaryDTO }>(
        `/api/v1/plushkin/threads/${conversationId}`,
        { title },
        token,
      ),
    deletePlushkinThread: (token: string, conversationId: string) =>
      t.del<{ ok: boolean }>(`/api/v1/plushkin/threads/${conversationId}`, token),
    getPlushkinPreferences: (token: string) =>
      t.get<{ preferences: PlushkinUserPreferencesDTO }>("/api/v1/plushkin/preferences", token),
    updatePlushkinPreferences: (token: string, preferences: Partial<PlushkinUserPreferencesDTO>) =>
      t.patch<{ ok: boolean; preferences: PlushkinUserPreferencesDTO }>(
        "/api/v1/plushkin/preferences",
        preferences,
        token,
      ),
    synthesizePlushkinTts: (token: string, text: string) =>
      t.post<{ audioBase64: string; mimeType: string; engine?: string }>(
        "/api/v1/plushkin/tts",
        { text },
        token,
      ),
    askPlushkinPrivateInMeeting: (
      token: string,
      meetingId: string,
      prompt: string,
      mode?: PlushkinResponseMode,
      history?: Array<{ role: "user" | "assistant"; content: string }>,
    ) =>
      t.post<{
        ok: boolean;
        answer: string;
        aiMeta: AiMessageMetaDTO;
        createdAt: string;
      }>(
        `/api/v1/meetings/${meetingId}/plushkin/ask-private`,
        {
          prompt,
          ...(mode ? { mode } : {}),
          ...(history && history.length > 0 ? { history } : {}),
        },
        token,
      ),
    stopPlushkinGeneration: (token: string, conversationId: string, requestId?: string) =>
      t.post<{ ok: boolean }>(
        `/api/v1/plushkin/chat/${conversationId}/stop`,
        requestId ? { requestId } : {},
        token,
      ),
    resetPlushkinContext: (token: string, conversationId: string) =>
      t.post<{ ok: boolean; message: T.ChatMessageDTO }>(
        `/api/v1/plushkin/chat/${conversationId}/reset`,
        {},
        token,
      ),
    sendPlushkinFeedback: (
      token: string,
      conversationId: string,
      messageId: string,
      feedback: AiMessageFeedback | null,
    ) =>
      t.post<{ ok: boolean; message: T.ChatMessageDTO }>(
        `/api/v1/conversations/${conversationId}/messages/${messageId}/ai-feedback`,
        { feedback },
        token,
      ),
    regeneratePlushkinMessage: (
      token: string,
      conversationId: string,
      messageId: string,
      options?: { mode?: PlushkinResponseMode; refinement?: PlushkinRefinementKind },
    ) =>
      t.post<{ ok: boolean; requestId: string }>(
        `/api/v1/conversations/${conversationId}/messages/${messageId}/ai-regenerate`,
        options ?? {},
        token,
      ),
    switchPlushkinVersion: (
      token: string,
      conversationId: string,
      messageId: string,
      versionIndex: number,
    ) =>
      t.patch<{ ok: boolean; message: T.ChatMessageDTO }>(
        `/api/v1/conversations/${conversationId}/messages/${messageId}/ai-version`,
        { versionIndex },
        token,
      ),
    editAndResendToPlushkin: (
      token: string,
      conversationId: string,
      messageId: string,
      content: string,
      aiMode?: PlushkinResponseMode,
    ) =>
      t.post<{ ok: boolean; message: T.ChatMessageDTO; requestId: string }>(
        `/api/v1/conversations/${conversationId}/messages/${messageId}/ai-edit-resend`,
        { content, ...(aiMode ? { aiMode } : {}) },
        token,
      ),
    getAdminAiToolLogs: (token: string) =>
      t.get<{ logs: T.AgentToolExecutionDTO[] }>("/api/v1/admin/ai-config/tool-logs", token),
    getAdminAiUsageStats: (token: string, range: T.AiUsageRange = "7d") =>
      t.get<{ stats: T.AiAgentUsageStatsDTO }>(
        `/api/v1/admin/ai-config/usage-stats?range=${encodeURIComponent(range)}`,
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
    ...createReleaseChannelsApiMethods(t),
  };
}
