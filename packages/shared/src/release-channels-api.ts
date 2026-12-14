import type {
  BootstrapReleaseFeedsInput,
  CreateReleaseFeedInput,
  ReleaseFeedPublicDTO,
  ReleaseFeedRunResultDTO,
  ReleaseRunDTO,
  RunReleaseFeedInput,
  UpdateReleaseFeedInput,
} from "./release-channels.js";

export interface ReleaseChannelsApiTransport {
  get: <R>(path: string, token?: string | null) => Promise<R>;
  post: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  patch: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  del: <R>(path: string, token?: string | null) => Promise<R>;
}

export function createReleaseChannelsApiMethods(t: ReleaseChannelsApiTransport) {
  return {
    listAdminReleaseChannels: (token: string) =>
      t.get<{ feeds: ReleaseFeedPublicDTO[]; runs: ReleaseRunDTO[] }>(
        "/api/v1/admin/ai/release-channels",
        token,
      ),
    bootstrapAdminReleaseChannels: (
      token: string,
      input: Partial<BootstrapReleaseFeedsInput> = {},
    ) =>
      t.post<{
        ok: boolean;
        feeds: ReleaseFeedPublicDTO[];
        createdChannels: number;
        createdFeeds: number;
        subscribedMembers: number;
      }>("/api/v1/admin/ai/release-channels/bootstrap", input, token),
    createAdminReleaseChannel: (token: string, input: CreateReleaseFeedInput) =>
      t.post<{ ok: boolean; feed: ReleaseFeedPublicDTO }>(
        "/api/v1/admin/ai/release-channels",
        input,
        token,
      ),
    updateAdminReleaseChannel: (token: string, id: string, input: UpdateReleaseFeedInput) =>
      t.patch<{ ok: boolean; feed: ReleaseFeedPublicDTO }>(
        `/api/v1/admin/ai/release-channels/${id}`,
        input,
        token,
      ),
    deleteAdminReleaseChannel: (token: string, id: string) =>
      t.del<{ ok: boolean }>(`/api/v1/admin/ai/release-channels/${id}`, token),
    syncAdminReleaseChannelMembers: (token: string, id: string) =>
      t.post<{ ok: boolean; subscribedCount: number }>(
        `/api/v1/admin/ai/release-channels/${id}/sync-members`,
        {},
        token,
      ),
    runAdminReleaseChannel: (token: string, id: string, input: Partial<RunReleaseFeedInput> = {}) =>
      t.post<ReleaseFeedRunResultDTO>(`/api/v1/admin/ai/release-channels/${id}/run`, input, token),
  };
}
