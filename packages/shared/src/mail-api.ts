import type * as T from "./types.js";

export interface MailApiTransport {
  get: <R>(path: string, token?: string | null) => Promise<R>;
  post: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  patch: <R>(path: string, body?: unknown, token?: string | null) => Promise<R>;
  del: <R>(path: string, token?: string | null) => Promise<R>;
}

export function getExchangeMailAttachmentUrl(
  messageId: string,
  attachmentId: string,
  token?: string | null,
  download = false,
  baseUrl = "",
): string {
  const base = baseUrl.replace(/\/+$/, "");
  const path = `${base}/api/v1/exchange/mail/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`;
  const params = new URLSearchParams();
  if (token) params.set("token", token);
  if (download) params.set("download", "1");
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export function getExchangeMailEmlUrl(
  messageId: string,
  token?: string | null,
  baseUrl = "",
): string {
  const base = baseUrl.replace(/\/+$/, "");
  const path = `${base}/api/v1/exchange/mail/${encodeURIComponent(messageId)}/eml`;
  return token ? `${path}?token=${encodeURIComponent(token)}` : path;
}

type QueryStringBuilder = (params: Record<string, string | number | boolean | undefined>) => string;

export function createMailApiMethods(t: MailApiTransport, qs: QueryStringBuilder) {
  return {
    updateExchangeMailSettings: (token: string, body: Partial<T.ExchangeMailSettingsDTO>) =>
      t.patch<{ mailSettings: T.ExchangeMailSettingsDTO; account: T.ExchangeAccountDTO }>(
        "/api/v1/exchange/mail/settings",
        body,
        token,
      ),
    listExchangeMailFolders: (token: string) =>
      t.get<{ folders: T.ExchangeMailFolderDTO[]; flaggedCount: number }>(
        "/api/v1/exchange/mail/folders",
        token,
      ),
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
    listExchangeMail: (
      token: string,
      opts?: {
        folder?: T.ExchangeMailFolder;
        q?: string;
        searchAllFolders?: boolean;
        limit?: number;
        offset?: number;
        filter?: T.ExchangeMailFilter;
        sort?: T.ExchangeMailSort;
      },
    ) =>
      t.get<T.ExchangeMailListResponse>(
        `/api/v1/exchange/mail${qs({
          folder: opts?.folder,
          q: opts?.q?.trim(),
          searchAllFolders: opts?.searchAllFolders ? "1" : undefined,
          limit: opts?.limit,
          offset: opts?.offset,
          filter: opts?.filter && opts.filter !== "all" ? opts.filter : undefined,
          sort: opts?.sort && opts.sort !== "newest" ? opts.sort : undefined,
        })}`,
        token,
      ),
    markExchangeMailFolderReadAll: (token: string, folder: T.ExchangeMailFolder) =>
      t.post<{ ok: boolean; updatedCount: number; unreadInboxCount: number }>(
        "/api/v1/exchange/mail/folder/read-all",
        { folder },
        token,
      ),
    emptyExchangeMailFolder: (token: string, folder: "deleteditems" | "junkemail") =>
      t.post<{ ok: boolean; deletedCount: number; unreadInboxCount: number; flaggedCount: number }>(
        "/api/v1/exchange/mail/folder/empty",
        { folder },
        token,
      ),
    loadMoreExchangeMail: (
      token: string,
      opts: { folder: T.ExchangeMailFolder; offset?: number; limit?: number },
    ) =>
      t.post<T.ExchangeMailLoadMoreResponse>(
        "/api/v1/exchange/mail/load-more",
        { folder: opts.folder, offset: opts.offset, limit: opts.limit ?? 50 },
        token,
      ),
    searchServerExchangeMail: (
      token: string,
      opts: { q: string; folder?: T.ExchangeMailFolder; limit?: number },
    ) =>
      t.post<T.SearchServerExchangeMailResponse>(
        "/api/v1/exchange/mail/search-server",
        { q: opts.q, folder: opts.folder, limit: opts.limit ?? 40 },
        token,
      ),
    getExchangeMailThread: (
      token: string,
      opts: { threadKey?: string; conversationId?: string; scopeFolder?: T.ExchangeMailFolder },
    ) =>
      t.get<{ threadKey: string; messages: T.ExchangeMailMessageDTO[] }>(
        `/api/v1/exchange/mail/thread${qs({
          threadKey: opts.threadKey,
          conversationId: opts.conversationId,
          scopeFolder: opts.scopeFolder,
        })}`,
        token,
      ),
    getExchangeMailMessage: (token: string, messageId: string) =>
      t.get<{ message: T.ExchangeMailMessageDTO }>(`/api/v1/exchange/mail/${messageId}`, token),
    getExchangeMailHeaders: (token: string, messageId: string) =>
      t.get<{ headers: Array<{ name: string; value: string }> }>(
        `/api/v1/exchange/mail/${messageId}/headers`,
        token,
      ),
    markExchangeMailRead: (token: string, messageId: string, isRead: boolean) =>
      t.patch<{ message: T.ExchangeMailMessageDTO; syncedToServer?: boolean }>(
        `/api/v1/exchange/mail/${messageId}/read`,
        { isRead },
        token,
      ),
    markExchangeMailThreadRead: (
      token: string,
      opts: { threadKey?: string; conversationId?: string; isRead: boolean },
    ) =>
      t.post<{ updatedIds: string[]; unreadInboxCount: number; syncedToServer?: boolean }>(
        "/api/v1/exchange/mail/thread/read",
        opts,
        token,
      ),
    flagExchangeMail: (token: string, messageId: string, isFlagged: boolean) =>
      t.patch<{
        message: T.ExchangeMailMessageDTO;
        flaggedCount: number;
        syncedToServer?: boolean;
      }>(`/api/v1/exchange/mail/${messageId}/flag`, { isFlagged }, token),
    bulkExchangeMailAction: (token: string, body: T.BulkExchangeMailActionInput) =>
      t.post<{
        ok: boolean;
        updatedCount: number;
        syncedToServer?: boolean;
        unreadInboxCount: number;
        flaggedCount: number;
        movedItems?: Array<{ id: string; prevFolder: string }>;
      }>("/api/v1/exchange/mail/bulk", body, token),
    moveExchangeMailMessage: (
      token: string,
      messageId: string,
      targetFolder: T.ExchangeMailFolder,
    ) =>
      t.post<{ message: T.ExchangeMailMessageDTO; syncedToServer?: boolean }>(
        `/api/v1/exchange/mail/${messageId}/move`,
        { targetFolder },
        token,
      ),
    deleteExchangeMailMessage: (token: string, messageId: string) =>
      t.del<{ ok: boolean; hardDeleted: boolean; syncedToServer?: boolean }>(
        `/api/v1/exchange/mail/${messageId}`,
        token,
      ),
    sendExchangeMail: (token: string, body: T.SendExchangeMailInput) =>
      t.post<{
        ok: boolean;
        message: T.ExchangeMailMessageDTO | null;
        scheduled?: T.ExchangeScheduledMailDTO | null;
      }>("/api/v1/exchange/mail/send", body, token),
    listScheduledExchangeMail: (token: string) =>
      t.get<{ items: T.ExchangeScheduledMailDTO[] }>("/api/v1/exchange/mail/scheduled", token),
    cancelScheduledExchangeMail: (token: string, id: string) =>
      t.del<{ ok: boolean; payload?: T.SendExchangeMailInput }>(
        `/api/v1/exchange/mail/scheduled/${id}`,
        token,
      ),
    setExchangeMailCategories: (token: string, messageId: string, categories: string[]) =>
      t.patch<{ message: T.ExchangeMailMessageDTO; syncedToServer?: boolean }>(
        `/api/v1/exchange/mail/${messageId}/categories`,
        { categories },
        token,
      ),
    getExchangeOof: (token: string) =>
      t.get<{ oof: T.ExchangeOofSettingsDTO }>("/api/v1/exchange/mail/oof", token),
    updateExchangeOof: (token: string, body: T.ExchangeOofSettingsDTO) =>
      t.patch<{ ok: boolean; oof: T.ExchangeOofSettingsDTO }>(
        "/api/v1/exchange/mail/oof",
        body,
        token,
      ),
    getExchangeMailInviteInfo: (token: string, messageId: string, attachmentId: string) =>
      t.get<{ invite: T.ExchangeMailInviteInfoDTO }>(
        `/api/v1/exchange/mail/${messageId}/invite/${encodeURIComponent(attachmentId)}`,
        token,
      ),
    rsvpExchangeMailInvite: (
      token: string,
      messageId: string,
      response: "accept" | "tentative" | "decline",
    ) =>
      t.post<{
        ok: boolean;
        response: "accept" | "tentative" | "decline";
        syncedToServer: boolean;
        meetingInvite?: T.ExchangeMailInviteInfoDTO | null;
      }>(`/api/v1/exchange/mail/${messageId}/rsvp`, { response }, token),
  };
}
