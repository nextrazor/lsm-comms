import {
  DEFAULT_EXCHANGE_MAIL_SETTINGS,
  type ExchangeAccountDTO,
  type ExchangeMailFilter,
  type ExchangeMailFolder,
  type ExchangeMailFolderDTO,
  type ExchangeMailMessageDTO,
  type ExchangeMailSettingsDTO,
  type ExchangeMailSort,
  type PublicUser,
  type SendExchangeMailAttachmentInput,
} from "@lsm/shared/client";
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { api } from "../api";
import type { MailComposeInitial } from "../components/MailPanel";
import {
  buildMeetingDraftFromMail,
  buildReplyComposeInitial,
  hydrateDraftComposeInitial,
} from "./mailDomainHelpers";
import type { MeetingModalDraft } from "./useCalendarDomain";
import { useMailExtras } from "./useMailExtras";
import { type MailUndoToast, useMailMutations } from "./useMailMutations";

export type { RefreshMailFn } from "./useMailExtras";
export type { MailUndoToast };

const MAIL_PAGE_SIZE = 40;

export function useMailDomain(opts: {
  token: string | null;
  user: PublicUser | null;
  effectiveNav: string;
  effectiveNavRef: MutableRefObject<string>;
  isExternalUser: boolean;
  directoryUsers: PublicUser[];
  loadDirectoryUsers: (authToken: string) => Promise<void>;
  refreshMeetings: (authToken: string) => Promise<void>;
  refreshCalendarNow: () => Promise<void>;
  setActiveNav: (nav: "chats" | "contacts" | "meetings" | "calendar" | "mail" | "admin") => void;
  openMeetingDraft: (draft: MeetingModalDraft) => void;
  setWorkspaceError: Dispatch<SetStateAction<string | null>>;
}) {
  const {
    token,
    user,
    effectiveNav,
    effectiveNavRef,
    isExternalUser,
    directoryUsers,
    loadDirectoryUsers,
    refreshCalendarNow,
    setActiveNav,
    openMeetingDraft,
    setWorkspaceError,
  } = opts;

  const [exchangeAccount, setExchangeAccount] = useState<ExchangeAccountDTO | null>(null);
  const [exchangeModalOpen, setExchangeModalOpen] = useState(false);
  const [exchangeModalTab, setExchangeModalTab] = useState<"ews" | "ics">("ews");
  const [mailFolder, setMailFolder] = useState<ExchangeMailFolder>("inbox");
  const [mailFolders, setMailFolders] = useState<ExchangeMailFolderDTO[]>([]);
  const [mailSearch, setMailSearch] = useState("");
  const [mailSearchAllFolders, setMailSearchAllFolders] = useState(false);
  const [mailFilter, setMailFilter] = useState<ExchangeMailFilter>("all");
  const [mailSort, setMailSort] = useState<ExchangeMailSort>("newest");
  const [mailMessages, setMailMessages] = useState<ExchangeMailMessageDTO[]>([]);
  const [mailThreadCounts, setMailThreadCounts] = useState<Record<string, number>>({});
  const [mailTotalCount, setMailTotalCount] = useState(0);
  const [mailRemoteTotalCount, setMailRemoteTotalCount] = useState<number | null>(null);
  const [mailHasMore, setMailHasMore] = useState(false);
  const [mailHasMoreOnServer, setMailHasMoreOnServer] = useState(false);
  const [mailLoadingMore, setMailLoadingMore] = useState(false);
  const [unreadInboxCount, setUnreadInboxCount] = useState(0);
  const [flaggedCount, setFlaggedCount] = useState(0);
  const [mailLoading, setMailLoading] = useState(false);
  const [mailLoadError, setMailLoadError] = useState<string | null>(null);
  const [selectedMailMessage, setSelectedMailMessage] = useState<ExchangeMailMessageDTO | null>(
    null,
  );
  const [selectedMailThread, setSelectedMailThread] = useState<ExchangeMailMessageDTO[]>([]);
  const [mailThreadLoading, setMailThreadLoading] = useState(false);
  const [mailSettingsOpen, setMailSettingsOpen] = useState(false);
  const [mailSettingsSaving, setMailSettingsSaving] = useState(false);
  const [mailComposeOpen, setMailComposeOpen] = useState(false);
  const [mailComposeInitial, setMailComposeInitial] = useState<MailComposeInitial | null>(null);
  const [mailSending, setMailSending] = useState(false);
  const [mailUndoToast, setMailUndoToast] = useState<MailUndoToast | null>(null);
  const [pendingSendToast, setPendingSendToast] = useState<MailUndoToast | null>(null);

  const mailSettings: ExchangeMailSettingsDTO =
    exchangeAccount?.mailSettings ?? DEFAULT_EXCHANGE_MAIL_SETTINGS;
  const mailSelectReqIdRef = useRef(0);
  const mailRefreshReqIdRef = useRef(0);
  const mailLoadedCountRef = useRef(0);
  mailLoadedCountRef.current = mailMessages.length;
  const toastTimerRef = useRef<number | null>(null);
  const mailRefreshArgsRef = useRef({
    folder: mailFolder,
    search: mailSearch,
    searchAllFolders: mailSearchAllFolders,
    filter: mailFilter,
    sort: mailSort,
  });
  mailRefreshArgsRef.current = {
    folder: mailFolder,
    search: mailSearch,
    searchAllFolders: mailSearchAllFolders,
    filter: mailFilter,
    sort: mailSort,
  };

  const showMailToast = useCallback(
    (label: string, undo?: () => Promise<void>, durationMs = 6500) => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      const id = Date.now();
      const effectiveMs = Math.max(2500, durationMs);
      setMailUndoToast({
        id,
        label,
        expiresAt: durationMs !== 6500 ? id + effectiveMs : undefined,
        undo,
      });
      toastTimerRef.current = window.setTimeout(() => {
        setMailUndoToast((cur) => (cur?.id === id ? null : cur));
      }, effectiveMs + 300);
    },
    [],
  );

  const refreshExchangeAccount = useCallback(
    async (authToken: string) => {
      try {
        const res = await api.getExchangeAccount(authToken);
        setExchangeAccount(res.account);
        if (res.account?.status === "connected" && effectiveNavRef.current !== "mail") {
          void api
            .listExchangeMail(authToken, { folder: "inbox", limit: 10 })
            .then((r) => {
              setUnreadInboxCount(r.unreadInboxCount);
              setFlaggedCount(r.flaggedCount);
            })
            .catch(() => {});
        }
      } catch {
        /* ignore */
      }
    },
    [effectiveNavRef],
  );

  const refreshMail = useCallback(
    async (
      authToken: string,
      folder: ExchangeMailFolder,
      q?: string,
      filterOverride?: ExchangeMailFilter,
      sortOverride?: ExchangeMailSort,
      searchAllOverride?: boolean,
      preserveLoadedCount = false,
    ) => {
      const reqId = ++mailRefreshReqIdRef.current;
      setMailLoading(true);
      setMailLoadError(null);
      try {
        const effFilter = filterOverride ?? mailRefreshArgsRef.current.filter;
        const effSort = sortOverride ?? mailRefreshArgsRef.current.sort;
        const effSearchAll = searchAllOverride ?? mailRefreshArgsRef.current.searchAllFolders;
        const effLimit = preserveLoadedCount
          ? Math.min(200, Math.max(MAIL_PAGE_SIZE, mailLoadedCountRef.current))
          : MAIL_PAGE_SIZE;
        const [res, foldersRes] = await Promise.all([
          api.listExchangeMail(authToken, {
            folder,
            q,
            searchAllFolders: effSearchAll,
            filter: effFilter,
            sort: effSort,
            limit: effLimit,
            offset: 0,
          }),
          api.listExchangeMailFolders(authToken).catch(() => null),
        ]);
        if (reqId !== mailRefreshReqIdRef.current) return;
        setMailMessages(res.messages);
        setMailThreadCounts(res.threadCounts ?? {});
        setMailTotalCount(res.totalCount);
        setMailRemoteTotalCount(res.remoteTotalCount);
        setMailHasMore(res.hasMore);
        setMailHasMoreOnServer(res.hasMoreOnServer);
        setUnreadInboxCount(res.unreadInboxCount);
        setFlaggedCount(res.flaggedCount);
        if (foldersRes) setMailFolders(foldersRes.folders);
        setSelectedMailMessage((prev) => {
          if (!prev) return null;
          const match = res.messages.find((m) => m.id === prev.id);
          if (!match) return prev;
          return {
            ...match,
            bodyText: match.bodyText ?? prev.bodyText,
            bodyHtml: match.bodyHtml ?? prev.bodyHtml,
          };
        });
      } catch (err) {
        if (reqId !== mailRefreshReqIdRef.current) return;
        setMailLoadError(err instanceof Error ? err.message : "Не удалось загрузить письма");
      } finally {
        if (reqId === mailRefreshReqIdRef.current) setMailLoading(false);
      }
    },
    [],
  );

  const handleLoadMoreMail = useCallback(async () => {
    if (!token || mailLoadingMore) return;
    setMailLoadingMore(true);
    try {
      const { folder, search, searchAllFolders, filter, sort } = mailRefreshArgsRef.current;
      const trimmed = search.trim() || undefined;
      const pulledFromServer = !mailHasMore && mailHasMoreOnServer;
      if (pulledFromServer) {
        const serverRes = await api.loadMoreExchangeMail(token, { folder, limit: 50 });
        setMailRemoteTotalCount(serverRes.remoteTotalCount);
        setMailHasMoreOnServer(serverRes.hasMoreOnServer);
      }
      const reloadFromStart = pulledFromServer && sort === "oldest";
      const nextRes = await api.listExchangeMail(token, {
        folder,
        q: trimmed,
        searchAllFolders,
        filter,
        sort,
        limit: reloadFromStart
          ? Math.min(200, mailMessages.length + MAIL_PAGE_SIZE)
          : MAIL_PAGE_SIZE,
        offset: reloadFromStart ? 0 : mailMessages.length,
      });
      setMailMessages((prev) => {
        if (reloadFromStart) return nextRes.messages;
        const seen = new Set(prev.map((m) => m.id));
        return [...prev, ...nextRes.messages.filter((m) => !seen.has(m.id))];
      });
      if (nextRes.threadCounts) {
        setMailThreadCounts((prev) => ({ ...prev, ...nextRes.threadCounts }));
      }
      setMailTotalCount(nextRes.totalCount);
      setMailRemoteTotalCount(nextRes.remoteTotalCount);
      setMailHasMore(nextRes.hasMore);
      setMailHasMoreOnServer(nextRes.hasMoreOnServer);
      setUnreadInboxCount(nextRes.unreadInboxCount);
      setFlaggedCount(nextRes.flaggedCount);
      void api
        .listExchangeMailFolders(token)
        .then((fr) => setMailFolders(fr.folders))
        .catch(() => {});
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "Не удалось загрузить ещё письма");
    } finally {
      setMailLoadingMore(false);
    }
  }, [
    token,
    mailLoadingMore,
    mailHasMore,
    mailHasMoreOnServer,
    mailMessages.length,
    setWorkspaceError,
  ]);

  const exchangeStatus = exchangeAccount?.status;
  useEffect(() => {
    if (!token || !user || isExternalUser || effectiveNav !== "mail") return;
    if (directoryUsers.length === 0) void loadDirectoryUsers(token);
    if (!exchangeStatus || exchangeStatus === "disconnected") return;
    const trimmed = mailSearch.trim();
    const timer = window.setTimeout(
      () => {
        void refreshMail(
          token,
          mailFolder,
          trimmed || undefined,
          mailFilter,
          mailSort,
          mailSearchAllFolders,
        );
      },
      trimmed ? 200 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [
    token,
    user,
    isExternalUser,
    effectiveNav,
    exchangeStatus,
    mailFolder,
    mailSearch,
    mailSearchAllFolders,
    mailFilter,
    mailSort,
    refreshMail,
    directoryUsers.length,
    loadDirectoryUsers,
  ]);

  const handleSelectMailMessage = useCallback(
    async (msg: ExchangeMailMessageDTO) => {
      if (!token) return;
      const reqId = ++mailSelectReqIdRef.current;
      setSelectedMailMessage(msg);
      setSelectedMailThread([msg]);
      setMailThreadLoading(true);
      try {
        const [fullRes, threadRes] = await Promise.all([
          api.getExchangeMailMessage(token, msg.id),
          api
            .getExchangeMailThread(token, {
              threadKey: msg.threadKey,
              conversationId: msg.conversationId ?? undefined,
              scopeFolder: mailRefreshArgsRef.current.folder,
            })
            .catch(() => null),
        ]);
        if (reqId !== mailSelectReqIdRef.current) return;
        let latest = fullRes.message;
        let thread =
          threadRes && threadRes.messages.length > 0
            ? threadRes.messages.map((m) => (m.id === latest.id ? latest : m))
            : [latest];
        setSelectedMailMessage(latest);
        setSelectedMailThread(thread);
        setMailMessages((prev) => prev.map((m) => (m.id === msg.id ? latest : m)));

        const unreadInThread = mailSettings.groupByConversation
          ? thread.filter((m) => !m.isRead)
          : !latest.isRead
            ? [latest]
            : [];
        if (mailSettings.markReadOnOpen && unreadInThread.length > 0) {
          if (mailSettings.groupByConversation && unreadInThread.length > 1) {
            const tr = await api.markExchangeMailThreadRead(token, {
              threadKey: latest.threadKey,
              conversationId: latest.conversationId ?? undefined,
              isRead: true,
            });
            if (reqId !== mailSelectReqIdRef.current) return;
            const idSet = new Set(tr.updatedIds);
            latest = { ...latest, isRead: true };
            thread = thread.map((m) => (idSet.has(m.id) || !m.isRead ? { ...m, isRead: true } : m));
            setSelectedMailMessage(latest);
            setSelectedMailThread(thread);
            setMailMessages((prev) =>
              prev.map((m) => (idSet.has(m.id) ? { ...m, isRead: true } : m)),
            );
            setUnreadInboxCount(tr.unreadInboxCount);
          } else {
            const target = unreadInThread[0]!;
            const readRes = await api.markExchangeMailRead(token, target.id, true);
            if (reqId !== mailSelectReqIdRef.current) return;
            if (target.id === latest.id) latest = readRes.message;
            thread = thread.map((m) => (m.id === target.id ? readRes.message : m));
            setSelectedMailMessage(latest);
            setSelectedMailThread(thread);
            setMailMessages((prev) => prev.map((m) => (m.id === target.id ? readRes.message : m)));
            if (target.folder === "inbox") setUnreadInboxCount((c) => Math.max(0, c - 1));
          }
          void api
            .listExchangeMailFolders(token)
            .then((fr) => setMailFolders(fr.folders))
            .catch(() => {});
        }
      } catch {
        /* keep preview */
      } finally {
        if (reqId === mailSelectReqIdRef.current) setMailThreadLoading(false);
      }
    },
    [token, mailSettings.markReadOnOpen, mailSettings.groupByConversation],
  );

  const handleSaveMailSettings = useCallback(
    async (next: ExchangeMailSettingsDTO) => {
      if (!token) return;
      setMailSettingsSaving(true);
      try {
        const res = await api.updateExchangeMailSettings(token, next);
        setExchangeAccount(res.account);
      } finally {
        setMailSettingsSaving(false);
      }
    },
    [token],
  );

  const mutations = useMailMutations({
    token,
    user,
    exchangeAccount,
    mailFolder,
    mailFolders,
    mailSearch,
    mailSettings,
    mailSending,
    selectedMailMessage,
    setMailFolders,
    setMailMessages,
    setSelectedMailMessage,
    setSelectedMailThread,
    setUnreadInboxCount,
    setFlaggedCount,
    setMailSending,
    setMailComposeOpen,
    setMailComposeInitial,
    setWorkspaceError,
    refreshMail,
    showMailToast,
    setPendingSendToast,
  });

  const extras = useMailExtras({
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
  });

  useEffect(() => {
    if (token && effectiveNav === "mail" && exchangeStatus === "connected") {
      void extras.refreshScheduledMail();
    }
  }, [token, effectiveNav, exchangeStatus, extras.refreshScheduledMail]);

  const handleReplyToMail = useCallback(
    (
      msg: ExchangeMailMessageDTO,
      mode: "reply" | "reply_all" | "forward",
      carryOver?: {
        bodyText?: string;
        attachments?: Array<SendExchangeMailAttachmentInput & { size: number }>;
      },
    ) => {
      if (token && !isExternalUser && directoryUsers.length === 0) void loadDirectoryUsers(token);
      const myEmail = exchangeAccount?.email || user?.email || "";
      setMailComposeInitial(buildReplyComposeInitial(msg, mode, myEmail, carryOver));
      setMailComposeOpen(true);
    },
    [
      token,
      isExternalUser,
      directoryUsers.length,
      loadDirectoryUsers,
      exchangeAccount?.email,
      user?.email,
    ],
  );

  const handleOpenDraftInCompose = useCallback(
    (msg: ExchangeMailMessageDTO) => {
      if (token && !isExternalUser && directoryUsers.length === 0) void loadDirectoryUsers(token);
      void hydrateDraftComposeInitial(token, msg).then((init) => {
        setMailComposeInitial(init);
        setMailComposeOpen(true);
      });
    },
    [token, isExternalUser, directoryUsers.length, loadDirectoryUsers],
  );

  const handleComposeToEmail = useCallback(
    (email: string) => {
      if (token && !isExternalUser && directoryUsers.length === 0) void loadDirectoryUsers(token);
      setActiveNav("mail");
      setMailComposeInitial({ mode: "new", to: [email], cc: [], bcc: [], subject: "", body: "" });
      setMailComposeOpen(true);
    },
    [token, isExternalUser, directoryUsers.length, loadDirectoryUsers, setActiveNav],
  );

  const handleScheduleMeetingFromMail = useCallback(
    (msg: ExchangeMailMessageDTO) => {
      if (token && !isExternalUser && directoryUsers.length === 0) void loadDirectoryUsers(token);
      openMeetingDraft(buildMeetingDraftFromMail(msg, directoryUsers, user?.id));
    },
    [token, isExternalUser, directoryUsers, loadDirectoryUsers, user?.id, openMeetingDraft],
  );

  const resetMailState = useCallback(() => {
    mutations.cancelAllPendingSends();
    setExchangeAccount(null);
    setExchangeModalOpen(false);
    setMailMessages([]);
    setMailFolders([]);
    setMailThreadCounts({});
    setSelectedMailMessage(null);
    setSelectedMailThread([]);
    setUnreadInboxCount(0);
    setFlaggedCount(0);
    setMailLoadError(null);
    setMailComposeOpen(false);
    setMailSettingsOpen(false);
    setMailUndoToast(null);
  }, [mutations.cancelAllPendingSends]);

  return {
    exchangeAccount,
    setExchangeAccount,
    exchangeModalOpen,
    setExchangeModalOpen,
    exchangeModalTab,
    setExchangeModalTab,
    mailFolder,
    setMailFolder,
    mailFolders,
    mailSearch,
    setMailSearch,
    mailSearchAllFolders,
    setMailSearchAllFolders,
    mailFilter,
    setMailFilter,
    mailSort,
    setMailSort,
    mailMessages,
    setMailMessages,
    mailThreadCounts,
    mailTotalCount,
    mailRemoteTotalCount,
    mailHasMore,
    mailHasMoreOnServer,
    mailLoadingMore,
    unreadInboxCount,
    setUnreadInboxCount,
    flaggedCount,
    mailLoading,
    mailLoadError,
    selectedMailMessage,
    setSelectedMailMessage,
    selectedMailThread,
    setSelectedMailThread,
    mailThreadLoading,
    mailSettingsOpen,
    setMailSettingsOpen,
    mailSettingsSaving,
    mailComposeOpen,
    setMailComposeOpen,
    mailComposeInitial,
    setMailComposeInitial,
    mailSending,
    mailSettings,
    mailUndoToast: pendingSendToast ?? mailUndoToast,
    dismissMailUndoToast: () => {
      if (pendingSendToast) setPendingSendToast(null);
      else setMailUndoToast(null);
    },
    mailRefreshArgsRef,
    refreshExchangeAccount,
    refreshMail,
    handleLoadMoreMail,
    handleSelectMailMessage,
    handleSaveMailSettings,
    handleReplyToMail,
    handleOpenDraftInCompose,
    handleComposeToEmail,
    handleScheduleMeetingFromMail,
    resetMailState,
    ...mutations,
    ...extras,
  };
}
