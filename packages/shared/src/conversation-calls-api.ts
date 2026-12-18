import type { ConversationCallsResponseDTO } from "./meetings-list-types.js";

export interface ConversationCallsApiTransport {
  get: <R>(path: string, token?: string | null, opts?: { signal?: AbortSignal }) => Promise<R>;
}

export function createConversationCallsApiMethods(t: ConversationCallsApiTransport) {
  return {
    listConversationCalls: (
      token: string,
      conversationId: string,
      options?: { limit?: number; before?: string; signal?: AbortSignal },
    ) => {
      const params = new URLSearchParams();
      if (options?.limit) params.set("limit", String(options.limit));
      if (options?.before) params.set("before", options.before);
      const q = params.toString();
      return t.get<ConversationCallsResponseDTO>(
        `/api/v1/conversations/${encodeURIComponent(conversationId)}/calls${q ? `?${q}` : ""}`,
        token,
        { signal: options?.signal },
      );
    },
  };
}
