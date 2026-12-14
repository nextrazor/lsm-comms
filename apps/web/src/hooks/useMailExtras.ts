import {
  buildAuthAssetUrl,
  type ExchangeMailAttachmentDTO,
  type ExchangeMailFilter,
  type ExchangeMailFolder,
  type ExchangeMailFolderDTO,
  type ExchangeMailMessageDTO,
  type ExchangeMailSettingsDTO,
  type ExchangeMailSort,
  type ExchangeOofSettingsDTO,
  type ExchangeScheduledMailDTO,
} from "@lsm/shared/client";
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useState,
} from "react";
import { api } from "../api";
import type { MailComposeInitial } from "../components/MailPanel";
import { restoreComposeInitialFromPayload } from "./mailDomainHelpers";

const SAFE_BLOB_PREVIEW_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

async function fetchAuthedBlob(url: string, token: string): Promise<Blob> {
  const resp = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!resp.ok) throw new Error(`Ошибка загрузки (${resp.status})`);
  return resp.blob();
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener noreferrer";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export type RefreshMailFn = (
  authToken: string,
  folder: ExchangeMailFolder,
  q?: string,
  filterOverride?: ExchangeMailFilter,
  sortOverride?: ExchangeMailSort,
  searchAllOverride?: boolean,
  preserveLoadedCount?: boolean,
) => Promise<void>;

export function useMailExtras(opts: {
  token: string | null;
  mailFolder: ExchangeMailFolder;
  mailSearch: string;
  mailSettings: ExchangeMailSettingsDTO;
  mailRefreshArgsRef: MutableRefObject<{
    folder: ExchangeMailFolder;
    search: string;
    searchAllFolders: boolean;
    filter: ExchangeMailFilter;
    sort: ExchangeMailSort;
  }>;
  setMailFolder: Dispatch<SetStateAction<ExchangeMailFolder>>;
  setMailFolders: Dispatch<SetStateAction<ExchangeMailFolderDTO[]>>;
  setMailMessages: Dispatch<SetStateAction<ExchangeMailMessageDTO[]>>;
  setSelectedMailMessage: Dispatch<SetStateAction<ExchangeMailMessageDTO | null>>;
  setSelectedMailThread: Dispatch<SetStateAction<ExchangeMailMessageDTO[]>>;
  setUnreadInboxCount: Dispatch<SetStateAction<number>>;
  setFlaggedCount: Dispatch<SetStateAction<number>>;
  setMailComposeInitial: Dispatch<SetStateAction<MailComposeInitial | null>>;
  setMailComposeOpen: Dispatch<SetStateAction<boolean>>;
  setWorkspaceError: Dispatch<SetStateAction<string | null>>;
  refreshExchangeAccount: (authToken: string) => Promise<void>;
  refreshCalendarNow: () => Promise<void>;
  refreshMail: RefreshMailFn;
  handleSaveMailSettings: (next: ExchangeMailSettingsDTO) => Promise<void>;
  showMailToast: (label: string, undo?: () => Promise<void>, durationMs?: number) => void;
}) {
  const {
    token,
    mailFolder,
    mailSearch,
    mailSettings,
    mailRefreshArgsRef,
    setMailFolder,
    setMailFolders,
    setMailMessages,
    setSelectedMailMessage,
    setSelectedMailThread,
    setUnreadInboxCount,
    setFlaggedCount,
    setMailComposeInitial,
    setMailComposeOpen,
    setWorkspaceError,
    refreshExchangeAccount,
    refreshCalendarNow,
    refreshMail,
    handleSaveMailSettings,
    showMailToast,
  } = opts;
  const [scheduledMail, setScheduledMail] = useState<ExchangeScheduledMailDTO[]>([]);
  const [mailSearchingServer, setMailSearchingServer] = useState(false);
  const [exchangeSyncing, setExchangeSyncing] = useState(false);
  const [mailSyncing, setMailSyncing] = useState(false);

  const handleCreateMailFolder = useCallback(
    async (name: string) => {
      if (!token) return;
      const res = await api.createExchangeMailFolder(token, name);
      setMailFolders((prev) => [...prev, res.folder]);
    },
    [token, setMailFolders],
  );

  const handleRenameMailFolder = useCallback(
    async (folderKey: string, name: string) => {
      if (!token) return;
      await api.renameExchangeMailFolder(token, folderKey, name);
      setMailFolders((prev) => prev.map((f) => (f.id === folderKey ? { ...f, name } : f)));
    },
    [token, setMailFolders],
  );

  const handleDeleteMailFolder = useCallback(
    async (folderKey: string) => {
      if (!token) return;
      await api.deleteExchangeMailFolder(token, folderKey);
      if (mailFolder === folderKey) {
        setMailFolder("inbox");
        setSelectedMailMessage(null);
        setSelectedMailThread([]);
      }
      await refreshMail(
        token,
        mailFolder === folderKey ? "inbox" : mailFolder,
        mailSearch.trim() || undefined,
        undefined,
        undefined,
        undefined,
        mailFolder !== folderKey,
      );
    },
    [
      token,
      mailFolder,
      mailSearch,
      refreshMail,
      setMailFolder,
      setSelectedMailMessage,
      setSelectedMailThread,
    ],
  );

  const handleSearchExchangeGal = useCallback(
    async (q: string) => {
      if (!token) return [];
      const res = await api.searchExchangeContacts(token, q);
      return res.contacts;
    },
    [token],
  );

  const handleLoadExchangeOof = useCallback(async () => {
    if (!token) throw new Error("Не авторизован");
    const res = await api.getExchangeOof(token);
    return res.oof;
  }, [token]);

  const handleSaveExchangeOof = useCallback(
    async (next: ExchangeOofSettingsDTO) => {
      if (!token) return;
      await api.updateExchangeOof(token, next);
      showMailToast(
        next.state === "Disabled" ? "Автоответ Exchange выключен" : "Автоответ Exchange сохранён",
      );
    },
    [token, showMailToast],
  );

  const handleLoadMailInviteInfo = useCallback(
    async (messageId: string, attachmentId: string) => {
      if (!token) return null;
      const res = await api.getExchangeMailInviteInfo(token, messageId, attachmentId);
      return res.invite;
    },
    [token],
  );

  const handleRsvpMailInvite = useCallback(
    async (messageId: string, response: "accept" | "tentative" | "decline") => {
      if (!token) return;
      const res = await api.rsvpExchangeMailInvite(token, messageId, response);
      if (res.meetingInvite) {
        const inv = res.meetingInvite;
        setSelectedMailMessage((prev) =>
          prev?.id === messageId ? { ...prev, meetingInvite: inv } : prev,
        );
        setSelectedMailThread((prev) =>
          prev.map((m) => (m.id === messageId ? { ...m, meetingInvite: inv } : m)),
        );
      }
      const base =
        response === "accept"
          ? "Приглашение принято"
          : response === "tentative"
            ? "Ответ «Под вопросом» отправлен"
            : "Приглашение отклонено";
      showMailToast(
        res.syncedToServer === false ? `${base} (локально: Exchange недоступен)` : base,
      );
    },
    [token, showMailToast, setSelectedMailMessage, setSelectedMailThread],
  );

  const handleLoadMailHeaders = useCallback(
    async (messageId: string) => {
      if (!token) return [];
      const res = await api.getExchangeMailHeaders(token, messageId);
      return res.headers;
    },
    [token],
  );

  const handleDownloadMailEml = useCallback(
    async (msg: ExchangeMailMessageDTO) => {
      if (!token) return;
      const blob = await fetchAuthedBlob(`/api/v1/exchange/mail/${msg.id}/eml`, token);
      const safe = `${(msg.subject || "message").replace(/[^\p{L}\p{N}_ -]+/gu, "_").slice(0, 60)}.eml`;
      triggerBlobDownload(blob, safe);
    },
    [token],
  );

  const handleDownloadMailAttachment = useCallback(
    async (messageId: string, att: ExchangeMailAttachmentDTO) => {
      if (!token) return;
      const blob = await fetchAuthedBlob(
        `/api/v1/exchange/mail/${messageId}/attachments/${encodeURIComponent(att.attachmentId)}?download=1`,
        token,
      );
      triggerBlobDownload(blob, att.name || "attachment");
    },
    [token],
  );

  const handleFetchMailAttachmentBlobUrl = useCallback(
    async (messageId: string, att: ExchangeMailAttachmentDTO) => {
      if (!token) return null;
      const blob = await fetchAuthedBlob(
        `/api/v1/exchange/mail/${messageId}/attachments/${encodeURIComponent(att.attachmentId)}`,
        token,
      );
      const cleanType = (blob.type || att.contentType || "").split(";")[0]!.trim().toLowerCase();
      if (!SAFE_BLOB_PREVIEW_MIMES.has(cleanType)) return null;
      return URL.createObjectURL(new Blob([blob], { type: cleanType }));
    },
    [token],
  );

  const handleTrustImageSender = useCallback(
    (email: string) => {
      const clean = email.trim().toLowerCase();
      if (!clean) return;
      const existing = mailSettings.trustedImageSenders ?? [];
      if (existing.some((e) => e.toLowerCase() === clean)) return;
      void handleSaveMailSettings({
        ...mailSettings,
        trustedImageSenders: [...existing, clean].slice(0, 200),
      }).then(() => {
        showMailToast(`Картинки от ${clean} будут показываться автоматически`);
      });
    },
    [mailSettings, handleSaveMailSettings, showMailToast],
  );

  const getMailAttachmentUrl = useCallback(
    (messageId: string, attachmentId: string, download = true) => {
      if (!token) return "";
      return buildAuthAssetUrl(
        "",
        `/api/v1/exchange/mail/${messageId}/attachments/${encodeURIComponent(attachmentId)}`,
        token,
        download,
      );
    },
    [token],
  );

  const refreshScheduledMail = useCallback(async () => {
    if (!token) return;
    const res = await api.listScheduledExchangeMail(token).catch(() => null);
    if (res) setScheduledMail(res.items);
  }, [token]);

  const handleCancelScheduledMail = useCallback(
    async (id: string) => {
      if (!token) return;
      const res = await api.cancelScheduledExchangeMail(token, id);
      setScheduledMail((prev) => prev.filter((item) => item.id !== id));
      if (res.payload) {
        setMailComposeInitial(restoreComposeInitialFromPayload(res.payload));
        setMailComposeOpen(true);
      }
      showMailToast("Отложенная отправка отменена");
    },
    [token, setMailComposeInitial, setMailComposeOpen, showMailToast],
  );

  const handleSetMailCategories = useCallback(
    async (msg: ExchangeMailMessageDTO, categories: string[]) => {
      if (!token) return;
      const patch = (m: ExchangeMailMessageDTO) => (m.id === msg.id ? { ...m, categories } : m);
      setMailMessages((prev) => prev.map(patch));
      setSelectedMailMessage((prev) => (prev ? patch(prev) : null));
      setSelectedMailThread((prev) => prev.map(patch));
      const res = await api.setExchangeMailCategories(token, msg.id, categories);
      setMailMessages((prev) => prev.map((m) => (m.id === msg.id ? res.message : m)));
      setSelectedMailMessage((prev) => (prev?.id === msg.id ? res.message : prev));
      setSelectedMailThread((prev) => prev.map((m) => (m.id === msg.id ? res.message : m)));
      showMailToast(
        res.syncedToServer === false
          ? "Метки обновлены локально (Exchange недоступен)"
          : "Метки обновлены",
      );
    },
    [token, setMailMessages, setSelectedMailMessage, setSelectedMailThread, showMailToast],
  );

  const handleMarkFolderAllRead = useCallback(async () => {
    if (!token) return;
    try {
      const res = await api.markExchangeMailFolderReadAll(token, mailFolder);
      setUnreadInboxCount(res.unreadInboxCount);
      await refreshMail(
        token,
        mailFolder,
        mailSearch.trim() || undefined,
        undefined,
        undefined,
        undefined,
        true,
      );
      showMailToast(`Отмечено прочитанными: ${res.updatedCount}`);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось отметить прочитанными");
    }
  }, [
    token,
    mailFolder,
    mailSearch,
    refreshMail,
    showMailToast,
    setUnreadInboxCount,
    setWorkspaceError,
  ]);

  const handleEmptyFolder = useCallback(
    async (target: "deleteditems" | "junkemail") => {
      if (!token) return;
      try {
        const res = await api.emptyExchangeMailFolder(token, target);
        setUnreadInboxCount(res.unreadInboxCount);
        setFlaggedCount(res.flaggedCount);
        if (mailFolder === target) {
          setSelectedMailMessage(null);
          setSelectedMailThread([]);
        }
        await refreshMail(
          token,
          mailFolder,
          mailSearch.trim() || undefined,
          undefined,
          undefined,
          undefined,
          true,
        );
        showMailToast(`Папка очищена (удалено: ${res.deletedCount})`);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось очистить папку");
      }
    },
    [
      token,
      mailFolder,
      mailSearch,
      refreshMail,
      showMailToast,
      setUnreadInboxCount,
      setFlaggedCount,
      setSelectedMailMessage,
      setSelectedMailThread,
      setWorkspaceError,
    ],
  );

  const handleSearchServerMail = useCallback(async () => {
    const q = mailRefreshArgsRef.current.search.trim();
    if (!token || !q || mailSearchingServer) return;
    setMailSearchingServer(true);
    try {
      const folder = mailRefreshArgsRef.current.searchAllFolders
        ? undefined
        : mailRefreshArgsRef.current.folder;
      const res = await api.searchServerExchangeMail(token, { q, folder, limit: 40 });
      await refreshMail(
        token,
        mailRefreshArgsRef.current.folder,
        q,
        mailRefreshArgsRef.current.filter,
        mailRefreshArgsRef.current.sort,
        mailRefreshArgsRef.current.searchAllFolders,
      );
      showMailToast(
        res.syncedCount > 0
          ? `Найдено на сервере Exchange: ${res.syncedCount}`
          : "На сервере Exchange дополнительных писем не найдено",
      );
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Ошибка поиска на сервере Exchange");
    } finally {
      setMailSearchingServer(false);
    }
  }, [
    token,
    mailSearchingServer,
    mailRefreshArgsRef,
    refreshMail,
    showMailToast,
    setWorkspaceError,
  ]);

  const handleSyncExchangeCalendarNow = useCallback(async () => {
    if (!token || exchangeSyncing) return;
    setExchangeSyncing(true);
    setWorkspaceError(null);
    try {
      await api.syncExchangeCalendar(token);
      await refreshExchangeAccount(token);
      await refreshCalendarNow();
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : "Ошибка синхронизации календаря Exchange",
      );
    } finally {
      setExchangeSyncing(false);
    }
  }, [token, exchangeSyncing, refreshExchangeAccount, refreshCalendarNow, setWorkspaceError]);

  const handleSyncExchangeMailNow = useCallback(async () => {
    if (!token || mailSyncing) return;
    setMailSyncing(true);
    setWorkspaceError(null);
    try {
      await api.syncExchangeMail(token);
      await refreshExchangeAccount(token);
      await refreshMail(token, mailFolder, mailSearch.trim() || undefined);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Ошибка синхронизации почты Exchange");
    } finally {
      setMailSyncing(false);
    }
  }, [
    token,
    mailSyncing,
    refreshExchangeAccount,
    refreshMail,
    mailFolder,
    mailSearch,
    setWorkspaceError,
  ]);

  const handleToggleGroupByConversation = useCallback(() => {
    void handleSaveMailSettings({
      ...mailSettings,
      groupByConversation: !mailSettings.groupByConversation,
    });
  }, [handleSaveMailSettings, mailSettings]);

  return {
    mailSearchingServer,
    exchangeSyncing,
    mailSyncing,
    handleMarkFolderAllRead,
    handleEmptyFolder,
    handleSearchServerMail,
    handleSyncExchangeCalendarNow,
    handleSyncExchangeMailNow,
    handleToggleGroupByConversation,
    scheduledMail,
    refreshScheduledMail,
    handleCancelScheduledMail,
    handleSetMailCategories,
    getMailAttachmentUrl,
    handleCreateMailFolder,
    handleRenameMailFolder,
    handleDeleteMailFolder,
    handleSearchExchangeGal,
    handleLoadExchangeOof,
    handleSaveExchangeOof,
    handleLoadMailInviteInfo,
    handleRsvpMailInvite,
    handleLoadMailHeaders,
    handleDownloadMailEml,
    handleDownloadMailAttachment,
    handleFetchMailAttachmentBlobUrl,
    handleTrustImageSender,
  };
}
