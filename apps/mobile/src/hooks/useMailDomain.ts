import {
  buildDraftComposeInitial,
  buildMeetingDraftFromMail,
  buildReplyComposeInitial,
  DEFAULT_EXCHANGE_MAIL_SETTINGS,
  type ExchangeAccountDTO,
  type ExchangeMailFilter,
  type ExchangeMailFolder,
  type ExchangeMailFolderDTO,
  type ExchangeMailMessageDTO,
  type ExchangeMailSettingsDTO,
  type ExchangeMailSort,
  type ExchangeScheduledMailDTO,
  type MeetingModalDraft,
  type PublicUser,
  restoreComposeInitialFromPayload,
} from "@lsm/shared/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { mobileApi } from "../api";
import { getMailDensity, type MobileMailDensity, saveMailDensity } from "../storage";
import { hapticSuccess } from "../ui";
import {
  hydrateDraftCids,
  type MailComposeInitial,
  type MailUndoToastState,
  useMailActions,
} from "./useMailActions";

export type { MailComposeInitial, MailUndoToastState };

export interface UseMailDomainOptions {
  serverUrl: string;
  token: string | null;
  enabled: boolean;
  exchangeAccount: ExchangeAccountDTO | null;
  directoryUsers: PublicUser[];
  currentUserId: string;
  myEmail: string;
  onCreateMeetingFromMail?: (draft: MeetingModalDraft) => void;
  onExchangeAccountUpdated?: (acc: ExchangeAccountDTO) => void;
  onError?: (msg: string) => void;
  onToast?: (msg: string) => void;
}

const PAGE_SIZE = 40;

export function useMailDomain({
  serverUrl,
  token,
  enabled,
  exchangeAccount,
  directoryUsers,
  currentUserId,
  myEmail,
  onCreateMeetingFromMail,
  onExchangeAccountUpdated,
  onError,
  onToast,
}: UseMailDomainOptions) {
  const [folder, setFolder] = useState<ExchangeMailFolder>("inbox");
  const [folders, setFolders] = useState<ExchangeMailFolderDTO[]>([]);
  const [messages, setMessages] = useState<ExchangeMailMessageDTO[]>([]);
  const [unreadInboxCount, setUnreadInboxCount] = useState(0);
  const [flaggedCount, setFlaggedCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [remoteTotalCount, setRemoteTotalCount] = useState<number | null>(null);
  const [hasMoreOnServer, setHasMoreOnServer] = useState(false);
  const [threadCounts, setThreadCounts] = useState<Record<string, number>>({});
  const [search, setSearch] = useState("");
  const [searchAllFolders, setSearchAllFolders] = useState(false);
  const [filter, setFilter] = useState<ExchangeMailFilter>("all");
  const [sort, setSort] = useState<ExchangeMailSort>("newest");
  const [density, setDensity] = useState<MobileMailDensity>("comfortable");
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [serverSearching, setServerSearching] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [sending, setSending] = useState(false);
  const [selectedMessage, setSelectedMessage] = useState<ExchangeMailMessageDTO | null>(null);
  const [selectedThread, setSelectedThread] = useState<ExchangeMailMessageDTO[]>([]);
  const [scheduledMail, setScheduledMail] = useState<ExchangeScheduledMailDTO[]>([]);
  const [settings, setSettings] = useState<ExchangeMailSettingsDTO>(
    () => exchangeAccount?.mailSettings ?? DEFAULT_EXCHANGE_MAIL_SETTINGS,
  );
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeInitial, setComposeInitial] = useState<MailComposeInitial | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [actionToast, setActionToast] = useState<MailUndoToastState | null>(null);
  const [pendingSendToast, setPendingSendToast] = useState<MailUndoToastState | null>(null);

  const listReqRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (exchangeAccount?.mailSettings) setSettings(exchangeAccount.mailSettings);
  }, [exchangeAccount?.mailSettings]);

  useEffect(() => {
    void getMailDensity().then(setDensity);
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showUndoToast = useCallback(
    (label: string, undo?: () => Promise<void>, durationMs = 5500) => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      const id = Date.now() + Math.random();
      setActionToast({ id, label, expiresAt: Date.now() + durationMs, undo });
      toastTimerRef.current = setTimeout(() => {
        setActionToast((cur) => (cur?.id === id ? null : cur));
      }, durationMs);
    },
    [],
  );

  const fetchFoldersAndScheduled = useCallback(async () => {
    if (!token || !enabled) return;
    try {
      const [fRes, sRes] = await Promise.all([
        mobileApi.listExchangeMailFolders(serverUrl, token),
        mobileApi.listScheduledExchangeMail(serverUrl, token).catch(() => ({ items: [] })),
      ]);
      setFolders(fRes.folders);
      setFlaggedCount(fRes.flaggedCount);
      const inbox = fRes.folders.find((f) => f.systemType === "inbox" || f.id === "inbox");
      if (inbox) setUnreadInboxCount(inbox.unreadCount);
      setScheduledMail(sRes.items);
    } catch {
      // Non-fatal background count refresh
    }
  }, [enabled, serverUrl, token]);

  const fetchList = useCallback(
    async (opts?: { limit?: number; silent?: boolean }) => {
      if (!token || !enabled) return;
      const reqId = ++listReqRef.current;
      if (!opts?.silent) setLoading(true);
      try {
        const res = await mobileApi.listExchangeMail(serverUrl, token, {
          folder,
          q: search,
          searchAllFolders,
          filter,
          sort,
          offset: 0,
          limit: opts?.limit ?? PAGE_SIZE,
        });
        if (reqId !== listReqRef.current) return;
        setMessages(res.messages);
        setUnreadInboxCount(res.unreadInboxCount);
        setFlaggedCount(res.flaggedCount);
        setTotalCount(res.totalCount);
        setHasMore(res.hasMore);
        setRemoteTotalCount(res.remoteTotalCount);
        setHasMoreOnServer(res.hasMoreOnServer);
        setThreadCounts(res.threadCounts ?? {});
        void fetchFoldersAndScheduled();
      } catch (err) {
        if (reqId === listReqRef.current) {
          onError?.(err instanceof Error ? err.message : "Не удалось загрузить почту");
        }
      } finally {
        if (reqId === listReqRef.current) setLoading(false);
      }
    },
    [
      enabled,
      fetchFoldersAndScheduled,
      filter,
      folder,
      onError,
      search,
      searchAllFolders,
      serverUrl,
      sort,
      token,
    ],
  );

  useEffect(() => {
    if (!enabled || !token) return;
    const t = setTimeout(() => {
      void fetchList();
    }, 180);
    return () => clearTimeout(t);
  }, [enabled, fetchList, token]);

  const refresh = useCallback(async () => {
    await fetchList({ limit: Math.max(PAGE_SIZE, messages.length), silent: true });
  }, [fetchList, messages.length]);

  const actions = useMailActions({
    serverUrl,
    token,
    folder,
    folders,
    settings,
    selectedMessage,
    setMessages,
    setSelectedMessage,
    setSelectedThread,
    setUnreadInboxCount,
    setFlaggedCount,
    setSending,
    setComposeOpen,
    setComposeInitial,
    setPendingSendToast,
    showUndoToast,
    fetchFoldersAndScheduled,
    refresh,
    onError,
    onToast,
  });

  const loadNextPage = useCallback(async () => {
    if (!token || !hasMore || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await mobileApi.listExchangeMail(serverUrl, token, {
        folder,
        q: search,
        searchAllFolders,
        filter,
        sort,
        offset: messages.length,
        limit: PAGE_SIZE,
      });
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...prev, ...res.messages.filter((m) => !seen.has(m.id))];
      });
      setHasMore(res.hasMore);
      setTotalCount(res.totalCount);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "Не удалось догрузить письма");
    } finally {
      setLoadingMore(false);
    }
  }, [
    filter,
    folder,
    hasMore,
    loadingMore,
    messages.length,
    onError,
    search,
    searchAllFolders,
    serverUrl,
    sort,
    token,
  ]);

  const loadMoreFromServer = useCallback(async () => {
    if (!token || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await mobileApi.loadMoreExchangeMail(serverUrl, token, {
        folder,
        offset: messages.length,
        limit: 50,
      });
      onToast?.(
        res.loadedCount > 0 ? `Загружено с сервера: ${res.loadedCount}` : "Новых писем нет",
      );
      await fetchList({ limit: Math.max(PAGE_SIZE, messages.length + res.loadedCount) });
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "Ошибка загрузки с Exchange");
    } finally {
      setLoadingMore(false);
    }
  }, [fetchList, folder, loadingMore, messages.length, onError, onToast, serverUrl, token]);

  const searchOnServer = useCallback(async () => {
    const q = search.trim();
    if (!token || !q || serverSearching) return;
    setServerSearching(true);
    try {
      const res = await mobileApi.searchServerExchangeMail(serverUrl, token, {
        q,
        folder: searchAllFolders ? undefined : folder,
      });
      setMessages(res.messages);
      onToast?.(`Найдено на сервере: ${res.messages.length}`);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "Ошибка поиска на сервере");
    } finally {
      setServerSearching(false);
    }
  }, [folder, onError, onToast, search, searchAllFolders, serverSearching, serverUrl, token]);

  const syncMail = useCallback(async () => {
    if (!token || syncing) return;
    setSyncing(true);
    try {
      await mobileApi.syncExchangeMail(serverUrl, token);
      hapticSuccess();
      onToast?.("Почта синхронизирована");
      await refresh();
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "Не удалось синхронизировать почту");
    } finally {
      setSyncing(false);
    }
  }, [onError, onToast, refresh, serverUrl, syncing, token]);

  const openMessage = useCallback(
    async (msg: ExchangeMailMessageDTO) => {
      if (!token) return;
      setSelectedMessage(msg);
      setSelectedThread([msg]);
      setLoadingThread(true);
      try {
        const res = await mobileApi.getExchangeMailThread(serverUrl, token, {
          threadKey: msg.threadKey,
          conversationId: msg.conversationId ?? undefined,
          scopeFolder: folder,
        });
        const list = res.messages.length > 0 ? res.messages : [msg];
        setSelectedThread(list);
        const latest = list.find((m) => m.id === msg.id) ?? list[list.length - 1] ?? msg;
        setSelectedMessage(latest);
        if (settings.markReadOnOpen && list.some((m) => !m.isRead)) {
          await mobileApi.markExchangeMailThreadRead(serverUrl, token, {
            threadKey: msg.threadKey,
            conversationId: msg.conversationId ?? undefined,
            isRead: true,
          });
          const readIds = new Set(list.map((m) => m.id));
          setSelectedThread((cur) => cur.map((m) => ({ ...m, isRead: true })));
          setMessages((cur) => cur.map((m) => (readIds.has(m.id) ? { ...m, isRead: true } : m)));
          void fetchFoldersAndScheduled();
        }
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Не удалось открыть цепочку");
      } finally {
        setLoadingThread(false);
      }
    },
    [fetchFoldersAndScheduled, folder, onError, serverUrl, settings.markReadOnOpen, token],
  );

  const createFolder = useCallback(
    async (name: string) => {
      if (!token) return;
      await mobileApi.createExchangeMailFolder(serverUrl, token, name);
      await fetchFoldersAndScheduled();
    },
    [fetchFoldersAndScheduled, serverUrl, token],
  );

  const renameFolder = useCallback(
    async (folderKey: string, name: string) => {
      if (!token) return;
      await mobileApi.renameExchangeMailFolder(serverUrl, token, folderKey, name);
      await fetchFoldersAndScheduled();
    },
    [fetchFoldersAndScheduled, serverUrl, token],
  );

  const deleteFolder = useCallback(
    async (folderKey: string) => {
      if (!token) return;
      await mobileApi.deleteExchangeMailFolder(serverUrl, token, folderKey);
      if (folder === folderKey) setFolder("inbox");
      await fetchFoldersAndScheduled();
    },
    [fetchFoldersAndScheduled, folder, serverUrl, token],
  );

  const markFolderReadAll = useCallback(async () => {
    if (!token) return;
    await mobileApi.markExchangeMailFolderReadAll(serverUrl, token, folder);
    onToast?.("Все письма в папке отмечены прочитанными");
    await refresh();
  }, [folder, onToast, refresh, serverUrl, token]);

  const emptyFolder = useCallback(
    async (target: "deleteditems" | "junkemail") => {
      if (!token) return;
      await mobileApi.emptyExchangeMailFolder(serverUrl, token, target);
      onToast?.("Папка очищена");
      await refresh();
    },
    [onToast, refresh, serverUrl, token],
  );

  const openNewCompose = useCallback((initial?: MailComposeInitial) => {
    setComposeInitial(initial ?? { mode: "new", to: [], cc: [], bcc: [] });
    setComposeOpen(true);
  }, []);

  const openReplyCompose = useCallback(
    (msg: ExchangeMailMessageDTO, mode: "reply" | "reply_all" | "forward") => {
      setComposeInitial(buildReplyComposeInitial(msg, mode, myEmail));
      setComposeOpen(true);
    },
    [myEmail],
  );

  const openDraftCompose = useCallback(
    async (msg: ExchangeMailMessageDTO) => {
      const base = buildDraftComposeInitial(msg);
      const hydrated = token ? await hydrateDraftCids(serverUrl, token, msg, base) : base;
      setComposeInitial(hydrated);
      setComposeOpen(true);
    },
    [serverUrl, token],
  );

  const cancelScheduled = useCallback(
    async (id: string) => {
      if (!token) return;
      const res = await mobileApi.cancelScheduledExchangeMail(serverUrl, token, id);
      await fetchFoldersAndScheduled();
      if (res.payload) {
        setComposeInitial(restoreComposeInitialFromPayload(res.payload));
        setComposeOpen(true);
        onToast?.("Отложенная отправка возвращена в редактор");
      }
    },
    [fetchFoldersAndScheduled, onToast, serverUrl, token],
  );

  const updateSettings = useCallback(
    async (patch: Partial<ExchangeMailSettingsDTO>) => {
      if (!token) return;
      const res = await mobileApi.updateExchangeMailSettings(serverUrl, token, patch);
      setSettings(res.mailSettings);
      onExchangeAccountUpdated?.(res.account);
    },
    [onExchangeAccountUpdated, serverUrl, token],
  );

  const trustSender = useCallback(
    async (email: string) => {
      const clean = email.trim().toLowerCase();
      if (!clean) return;
      const cur = settings.trustedImageSenders ?? [];
      if (cur.some((s) => s.toLowerCase() === clean)) return;
      await updateSettings({ trustedImageSenders: [...cur, clean] });
      onToast?.(`Картинки от ${clean} теперь загружаются всегда`);
    },
    [onToast, settings.trustedImageSenders, updateSettings],
  );

  const changeDensity = useCallback((next: MobileMailDensity) => {
    setDensity(next);
    void saveMailDensity(next);
  }, []);

  const createMeetingFromMessage = useCallback(
    (msg: ExchangeMailMessageDTO) => {
      onCreateMeetingFromMail?.(buildMeetingDraftFromMail(msg, directoryUsers, currentUserId));
    },
    [currentUserId, directoryUsers, onCreateMeetingFromMail],
  );

  return {
    folder,
    setFolder,
    folders,
    messages,
    unreadInboxCount,
    flaggedCount,
    totalCount,
    hasMore,
    remoteTotalCount,
    hasMoreOnServer,
    threadCounts,
    search,
    setSearch,
    searchAllFolders,
    setSearchAllFolders,
    filter,
    setFilter,
    sort,
    setSort,
    density,
    changeDensity,
    loading,
    loadingMore,
    syncing,
    serverSearching,
    loadingThread,
    sending,
    selectedMessage,
    setSelectedMessage,
    selectedThread,
    scheduledMail,
    settings,
    updateSettings,
    trustSender,
    composeOpen,
    setComposeOpen,
    composeInitial,
    setComposeInitial,
    settingsOpen,
    setSettingsOpen,
    undoToast: pendingSendToast ?? actionToast,
    dismissUndoToast: () => {
      setActionToast(null);
      setPendingSendToast(null);
    },
    refresh,
    loadNextPage,
    loadMoreFromServer,
    searchOnServer,
    syncMail,
    openMessage,
    createFolder,
    renameFolder,
    deleteFolder,
    markFolderReadAll,
    emptyFolder,
    openNewCompose,
    openReplyCompose,
    openDraftCompose,
    cancelScheduled,
    createMeetingFromMessage,
    ...actions,
  };
}
