import type {
  AdminFeedbackOverviewDTO,
  CreateProviderIncidentInput,
  FeedbackBotConfigDTO,
  FeedbackProduct,
  FeedbackSubmitResponseDTO,
  FeedbackTicketDetailDTO,
  FeedbackTriageInput,
  FeedbackTriageResultDTO,
  ProviderHealthCheckDTO,
  ProviderIncidentDTO,
  ProviderIncidentsResponseDTO,
  SubmitFeedbackCommentInput,
  SubmitFeedbackTicketInput,
  UpdateFeedbackBotInput,
  UpdateProviderIncidentInput,
} from "./feedback.js";
import type { ConversationSummaryDTO } from "./types.js";

export interface FeedbackApiTransport {
  get: <R>(path: string, token?: string | null) => Promise<R>;
  post: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  patch: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  del: <R>(path: string, token?: string | null) => Promise<R>;
}

export function createFeedbackApiMethods(t: FeedbackApiTransport) {
  return {
    openFeedbackBotDm: (token: string, product: FeedbackProduct) =>
      t.post<{ conversation: ConversationSummaryDTO; bot: FeedbackBotConfigDTO }>(
        `/api/v1/feedback/${product}/dm`,
        {},
        token,
      ),
    listProviderIncidents: (
      token: string,
      opts?: { product?: FeedbackProduct; includeResolved?: boolean; limit?: number },
    ) => {
      const qs = new URLSearchParams();
      if (opts?.product) qs.set("product", opts.product);
      if (opts?.includeResolved) qs.set("includeResolved", "true");
      if (opts?.limit) qs.set("limit", String(opts.limit));
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return t.get<ProviderIncidentsResponseDTO>(`/api/v1/feedback/incidents${suffix}`, token);
    },
    triageFeedback: (token: string, input: FeedbackTriageInput) =>
      t.post<{ ok: boolean; triage: FeedbackTriageResultDTO }>(
        "/api/v1/feedback/triage",
        input,
        token,
      ),
    submitFeedbackTicket: (
      token: string,
      product: FeedbackProduct,
      input: SubmitFeedbackTicketInput,
    ) => t.post<FeedbackSubmitResponseDTO>(`/api/v1/feedback/${product}/tickets`, input, token),
    getFeedbackTicket: (token: string, product: FeedbackProduct, ticketCode: string) =>
      t.get<FeedbackTicketDetailDTO>(
        `/api/v1/feedback/${product}/tickets/${encodeURIComponent(ticketCode)}`,
        token,
      ),
    addFeedbackTicketComment: (
      token: string,
      product: FeedbackProduct,
      ticketCode: string,
      input: SubmitFeedbackCommentInput,
    ) =>
      t.post<{ ok: boolean; commentId: string }>(
        `/api/v1/feedback/${product}/tickets/${encodeURIComponent(ticketCode)}/comments`,
        input,
        token,
      ),

    // --- Admin endpoints ---
    getAdminFeedbackOverview: (token: string) =>
      t.get<AdminFeedbackOverviewDTO>("/api/v1/admin/feedback/overview", token),
    updateAdminFeedbackBot: (
      token: string,
      product: FeedbackProduct,
      input: UpdateFeedbackBotInput,
    ) =>
      t.patch<{ ok: boolean; bot: FeedbackBotConfigDTO }>(
        `/api/v1/admin/feedback/bots/${product}`,
        input,
        token,
      ),
    rotateAdminFeedbackBotToken: (token: string, product: FeedbackProduct) =>
      t.post<{ ok: boolean; bot: FeedbackBotConfigDTO; apiToken: string }>(
        `/api/v1/admin/feedback/bots/${product}/rotate-token`,
        {},
        token,
      ),
    createAdminProviderIncident: (token: string, input: CreateProviderIncidentInput) =>
      t.post<{ ok: boolean; incident: ProviderIncidentDTO }>(
        "/api/v1/admin/feedback/incidents",
        input,
        token,
      ),
    updateAdminProviderIncident: (token: string, id: string, input: UpdateProviderIncidentInput) =>
      t.patch<{ ok: boolean; incident: ProviderIncidentDTO }>(
        `/api/v1/admin/feedback/incidents/${id}`,
        input,
        token,
      ),
    deleteAdminProviderIncident: (token: string, id: string) =>
      t.del<{ ok: boolean }>(`/api/v1/admin/feedback/incidents/${id}`, token),
    pollAdminProviderHealth: (token: string) =>
      t.post<{
        ok: boolean;
        providers: ProviderHealthCheckDTO[];
        incidents: ProviderIncidentDTO[];
      }>("/api/v1/admin/feedback/providers/poll", {}, token),
  };
}
