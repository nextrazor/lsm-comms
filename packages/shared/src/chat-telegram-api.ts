import type * as CT from "./chat-telegram-types.js";
import type { ChatMessageDTO, ConversationSummaryDTO, JoinMeetingResponse } from "./types.js";

export interface ChatTelegramApiTransport {
  get: <R>(path: string, token?: string | null) => Promise<R>;
  post: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  patch: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  del: <R>(path: string, token?: string | null) => Promise<R>;
}

export function createChatTelegramApiMethods(t: ChatTelegramApiTransport) {
  return {
    // --- Group Topics ---
    listTopics: (token: string, conversationId: string) =>
      t.get<{ topics: CT.ConversationTopicDTO[] }>(
        `/api/v1/conversations/${conversationId}/topics`,
        token,
      ),
    createTopic: (token: string, conversationId: string, body: CT.CreateTopicInput) =>
      t.post<{ topic: CT.ConversationTopicDTO }>(
        `/api/v1/conversations/${conversationId}/topics`,
        body,
        token,
      ),
    updateTopic: (
      token: string,
      conversationId: string,
      topicId: string,
      body: CT.UpdateTopicInput,
    ) =>
      t.patch<{ topic: CT.ConversationTopicDTO }>(
        `/api/v1/conversations/${conversationId}/topics/${topicId}`,
        body,
        token,
      ),
    deleteTopic: (token: string, conversationId: string, topicId: string) =>
      t.del<{ ok: boolean; topicId: string }>(
        `/api/v1/conversations/${conversationId}/topics/${topicId}`,
        token,
      ),
    markTopicRead: (token: string, conversationId: string, topicId: string) =>
      t.post<{ ok: boolean; lastReadAt: string }>(
        `/api/v1/conversations/${conversationId}/topics/${topicId}/read`,
        {},
        token,
      ),
    updateTopicPreferences: (
      token: string,
      conversationId: string,
      topicId: string,
      body: CT.UpdateTopicPreferencesInput,
    ) =>
      t.patch<{ ok: boolean; preferences: { mutedUntil: string | null } }>(
        `/api/v1/conversations/${conversationId}/topics/${topicId}/preferences`,
        body,
        token,
      ),

    // --- Invite Links & Join Requests ---
    listInviteLinks: (token: string, conversationId: string) =>
      t.get<{ links: CT.ConversationInviteLinkDTO[] }>(
        `/api/v1/conversations/${conversationId}/invite-links`,
        token,
      ),
    createInviteLink: (token: string, conversationId: string, body?: CT.CreateInviteLinkInput) =>
      t.post<{ link: CT.ConversationInviteLinkDTO }>(
        `/api/v1/conversations/${conversationId}/invite-links`,
        body ?? {},
        token,
      ),
    revokeInviteLink: (token: string, conversationId: string, linkId: string) =>
      t.del<{ ok: boolean }>(
        `/api/v1/conversations/${conversationId}/invite-links/${linkId}`,
        token,
      ),
    previewInviteLink: (token: string, code: string) =>
      t.get<CT.InviteLinkPreviewDTO>(`/api/v1/invite-links/${encodeURIComponent(code)}`, token),
    joinByInviteLink: (token: string, code: string) =>
      t.post<{
        status: "joined" | "pending_approval";
        conversation?: ConversationSummaryDTO;
        request?: CT.ConversationJoinRequestDTO;
      }>(`/api/v1/invite-links/${encodeURIComponent(code)}/join`, {}, token),
    listJoinRequests: (token: string, conversationId: string) =>
      t.get<{ requests: CT.ConversationJoinRequestDTO[] }>(
        `/api/v1/conversations/${conversationId}/join-requests`,
        token,
      ),
    resolveJoinRequest: (
      token: string,
      conversationId: string,
      requestId: string,
      decision: "approve" | "reject",
    ) =>
      t.post<{ ok: boolean; status: CT.JoinRequestStatus }>(
        `/api/v1/conversations/${conversationId}/join-requests/${requestId}/resolve`,
        { decision },
        token,
      ),
    listConversationBans: (token: string, conversationId: string) =>
      t.get<{ bans: CT.ConversationBanDTO[] }>(
        `/api/v1/conversations/${conversationId}/bans`,
        token,
      ),
    unbanConversationMember: (token: string, conversationId: string, userId: string) =>
      t.del<{ ok: boolean }>(`/api/v1/conversations/${conversationId}/bans/${userId}`, token),

    // --- Group Live Video Chats ---
    getGroupVideoChat: (token: string, conversationId: string) =>
      t.get<{ videoChat: CT.ActiveGroupVideoChatDTO | null }>(
        `/api/v1/conversations/${conversationId}/video-chat`,
        token,
      ),
    startGroupVideoChat: (
      token: string,
      conversationId: string,
      body?: CT.StartGroupVideoChatInput,
    ) =>
      t.post<{ videoChat: CT.ActiveGroupVideoChatDTO; session: JoinMeetingResponse }>(
        `/api/v1/conversations/${conversationId}/video-chat/start`,
        body ?? {},
        token,
      ),
    joinGroupVideoChat: (token: string, conversationId: string) =>
      t.post<{ videoChat: CT.ActiveGroupVideoChatDTO; session: JoinMeetingResponse }>(
        `/api/v1/conversations/${conversationId}/video-chat/join`,
        {},
        token,
      ),
    endGroupVideoChat: (token: string, conversationId: string) =>
      t.post<{ ok: boolean }>(`/api/v1/conversations/${conversationId}/video-chat/end`, {}, token),

    // --- Chat Bots & Bot API ---
    listChatBots: (token: string) => t.get<{ bots: CT.ChatBotDTO[] }>("/api/v1/bots", token),
    createChatBot: (token: string, body: CT.CreateChatBotInput) =>
      t.post<{ bot: CT.ChatBotDTO; apiToken: string; webhookSecret?: string | null }>(
        "/api/v1/bots",
        body,
        token,
      ),
    updateChatBot: (token: string, botId: string, body: CT.UpdateChatBotInput) =>
      t.patch<{ bot: CT.ChatBotDTO; webhookSecret?: string | null }>(
        `/api/v1/bots/${botId}`,
        body,
        token,
      ),
    rotateChatBotToken: (token: string, botId: string) =>
      t.post<{ bot: CT.ChatBotDTO; apiToken: string }>(
        `/api/v1/bots/${botId}/rotate-token`,
        {},
        token,
      ),
    rotateChatBotWebhookSecret: (token: string, botId: string) =>
      t.post<{ bot: CT.ChatBotDTO; webhookSecret: string }>(
        `/api/v1/bots/${botId}/rotate-webhook-secret`,
        {},
        token,
      ),
    deleteChatBot: (token: string, botId: string) =>
      t.del<{ ok: boolean }>(`/api/v1/bots/${botId}`, token),
    openBotDm: (token: string, botId: string) =>
      t.post<{ conversation: ConversationSummaryDTO }>(`/api/v1/bots/${botId}/dm`, {}, token),
    listConversationBots: (token: string, conversationId: string) =>
      t.get<{ bots: CT.ConversationBotDTO[] }>(
        `/api/v1/conversations/${conversationId}/bots`,
        token,
      ),
    attachBotToConversation: (
      token: string,
      conversationId: string,
      body: CT.AttachBotToConversationInput,
    ) =>
      t.post<{ bot: CT.ConversationBotDTO; bots: CT.ConversationBotDTO[] }>(
        `/api/v1/conversations/${conversationId}/bots`,
        body,
        token,
      ),
    updateConversationBot: (
      token: string,
      conversationId: string,
      botId: string,
      body: CT.UpdateConversationBotInput,
    ) =>
      t.patch<{ bot: CT.ConversationBotDTO }>(
        `/api/v1/conversations/${conversationId}/bots/${botId}`,
        body,
        token,
      ),
    detachBotFromConversation: (token: string, conversationId: string, botId: string) =>
      t.del<{ ok: boolean }>(`/api/v1/conversations/${conversationId}/bots/${botId}`, token),
    sendBotApiMessage: (botApiToken: string, body: CT.BotApiSendMessageInput) =>
      t.post<{ message: ChatMessageDTO }>("/api/v1/bot-api/messages", body, botApiToken),
  };
}
