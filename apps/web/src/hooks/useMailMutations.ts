import type {
  BulkExchangeMailAction,
  ExchangeAccountDTO,
  ExchangeMailFilter,
  ExchangeMailFolder,
  ExchangeMailFolderDTO,
  ExchangeMailMessageDTO,
  ExchangeMailSettingsDTO,
  ExchangeMailSort,
  PublicUser,
  SendExchangeMailAttachmentInput,
  SendExchangeMailInput,
} from "@lsm/shared/client";
import { type Dispatch, type SetStateAction, useCallback, useRef } from "react";
import { api } from "../api";
import type { MailComposeInitial } from "../components/MailPanel";
import {
  buildQuickReplySendPayload,
  formatBulkMailToastLabel,
  resolveMailFolderName,
  restoreComposeInitialFromPayload,
} from "./mailDomainHelpers";

export interface MailUndoToast {
  id: number;
  label: string;
  expiresAt?: number;
  undo?: () => Promise<void>;
}

export function useMailMutations(opts: {
  token: string | null;
  user: PublicUser | null;
  exchangeAccount: ExchangeAccountDTO | null;
  mailFolder: ExchangeMailFolder;
  mailFolders: ExchangeMailFolderDTO[];
  mailSearch: string;
  mailSettings: ExchangeMailSettingsDTO;
  mailSending: boolean;
  selectedMailMessage: ExchangeMailMessageDTO | null;
  setMailFolders: Dispatch<SetStateAction<ExchangeMailFolderDTO[]>>;
  setMailMessages: Dispatch<SetStateAction<ExchangeMailMessageDTO[]>>;
  setSelectedMailMessage: Dispatch<SetStateAction<ExchangeMailMessageDTO | null>>;
  setSelectedMailThread: Dispatch<SetStateAction<ExchangeMailMessageDTO[]>>;
  setUnreadInboxCount: Dispatch<SetStateAction<number>>;
  setFlaggedCount: Dispatch<SetStateAction<number>>;
  setMailSending: Dispatch<SetStateAction<boolean>>;
  setMailComposeOpen: Dispatch<SetStateAction<boolean>>;
  setMailComposeInitial: Dispatch<SetStateAction<MailComposeInitial | null>>;
  setWorkspaceError: Dispatch<SetStateAction<string | null>>;
  refreshMail: (
    authToken: string,
    folder: ExchangeMailFolder,
    q?: string,
    filterOverride?: ExchangeMailFilter,
    sortOverride?: ExchangeMailSort,
    searchAllOverride?: boolean,
    preserveLoadedCount?: boolean,
  ) => Promise<void>;
  showMailToast: (label: string, undo?: () => Promise<void>, durationMs?: number) => void;
  setPendingSendToast: Dispatch<SetStateAction<MailUndoToast | null>>;
}) {
  const {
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
  } = opts;
  const pendingSendsRef = useRef<Array<MailUndoToast & { cancel: () => void }>>([]);
  const cancelAllPendingSends = useCallback(() => {
    for (const item of pendingSendsRef.current) item.cancel();
    pendingSendsRef.current = [];
    setPendingSendToast(null);
  }, [setPendingSendToast]);

  const refreshPreservingPage = useCallback(
    (authToken: string, folder: ExchangeMailFolder) =>
      refreshMail(
        authToken,
        folder,
        mailSearch.trim() || undefined,
        undefined,
        undefined,
        undefined,
        true,
      ),
    [refreshMail, mailSearch],
  );

  const handleToggleMailRead = useCallback(
    async (msg: ExchangeMailMessageDTO) => {
      if (!token) return;
      try {
        const nextRead = !msg.isRead;
        const res = await api.markExchangeMailRead(token, msg.id, nextRead);
        if (selectedMailMessage?.id === msg.id) setSelectedMailMessage(res.message);
        setSelectedMailThread((prev) => prev.map((m) => (m.id === msg.id ? res.message : m)));
        setMailMessages((prev) => prev.map((m) => (m.id === msg.id ? res.message : m)));
        if (msg.folder === "inbox")
          setUnreadInboxCount((c) => Math.max(0, c + (nextRead ? -1 : 1)));
        setMailFolders((prev) =>
          prev.map((f) =>
            f.id === msg.folder
              ? { ...f, unreadCount: Math.max(0, f.unreadCount + (nextRead ? -1 : 1)) }
              : f,
          ),
        );
        if (res.syncedToServer === false) {
          showMailToast("Статус обновлён локально (Exchange недоступен)");
        }
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось обновить статус письма");
      }
    },
    [
      token,
      selectedMailMessage?.id,
      setSelectedMailMessage,
      setSelectedMailThread,
      setMailMessages,
      setUnreadInboxCount,
      setMailFolders,
      showMailToast,
      setWorkspaceError,
    ],
  );

  const handleMarkThreadRead = useCallback(
    async (msg: ExchangeMailMessageDTO, isRead: boolean) => {
      if (!token) return;
      try {
        const res = await api.markExchangeMailThreadRead(token, {
          threadKey: msg.threadKey,
          conversationId: msg.conversationId ?? undefined,
          isRead,
        });
        const idSet = new Set(res.updatedIds);
        setSelectedMailMessage((prev) =>
          prev && (prev.id === msg.id || idSet.has(prev.id)) ? { ...prev, isRead } : prev,
        );
        setSelectedMailThread((prev) =>
          prev.map((m) =>
            m.threadKey === msg.threadKey || idSet.has(m.id) ? { ...m, isRead } : m,
          ),
        );
        setMailMessages((prev) =>
          prev.map((m) =>
            m.threadKey === msg.threadKey || idSet.has(m.id) ? { ...m, isRead } : m,
          ),
        );
        setUnreadInboxCount(res.unreadInboxCount);
        void api
          .listExchangeMailFolders(token)
          .then((fr) => setMailFolders(fr.folders))
          .catch(() => {});
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : "Не удалось обновить статус цепочки",
        );
      }
    },
    [
      token,
      setSelectedMailMessage,
      setSelectedMailThread,
      setMailMessages,
      setUnreadInboxCount,
      setMailFolders,
      setWorkspaceError,
    ],
  );

  const handleToggleMailFlag = useCallback(
    async (msg: ExchangeMailMessageDTO) => {
      if (!token) return;
      const nextFlagged = !msg.isFlagged;
      const patch = (m: ExchangeMailMessageDTO) =>
        m.id === msg.id ? { ...m, isFlagged: nextFlagged } : m;
      setSelectedMailMessage((prev) => (prev ? patch(prev) : null));
      setSelectedMailThread((prev) => prev.map(patch));
      setMailMessages((prev) => prev.map(patch));
      setFlaggedCount((c) => Math.max(0, c + (nextFlagged ? 1 : -1)));
      try {
        const res = await api.flagExchangeMail(token, msg.id, nextFlagged);
        setSelectedMailMessage((prev) => (prev?.id === msg.id ? res.message : prev));
        setSelectedMailThread((prev) => prev.map((m) => (m.id === msg.id ? res.message : m)));
        setMailMessages((prev) =>
          mailFolder === "flagged" && !nextFlagged
            ? prev.filter((m) => m.id !== msg.id)
            : prev.map((m) => (m.id === msg.id ? res.message : m)),
        );
        setFlaggedCount(res.flaggedCount);
        if (res.syncedToServer === false) {
          showMailToast("Флажок обновлён локально (Exchange недоступен)");
        }
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось обновить флажок");
        await refreshPreservingPage(token, mailFolder);
      }
    },
    [
      token,
      mailFolder,
      refreshPreservingPage,
      showMailToast,
      setSelectedMailMessage,
      setSelectedMailThread,
      setMailMessages,
      setFlaggedCount,
      setWorkspaceError,
    ],
  );

  const handleToggleThreadFlag = useCallback(
    async (messages: ExchangeMailMessageDTO[], nextFlagged: boolean) => {
      if (!token || messages.length === 0) return;
      const targetIds = nextFlagged
        ? [messages[messages.length - 1]!.id]
        : messages.filter((m) => m.isFlagged).map((m) => m.id);
      if (targetIds.length === 0) return;
      const idSet = new Set(targetIds);
      const patch = (m: ExchangeMailMessageDTO) =>
        idSet.has(m.id) ? { ...m, isFlagged: nextFlagged } : m;
      setSelectedMailMessage((prev) => (prev ? patch(prev) : null));
      setSelectedMailThread((prev) => prev.map(patch));
      setMailMessages((prev) =>
        mailFolder === "flagged" && !nextFlagged
          ? prev.filter((m) => !idSet.has(m.id))
          : prev.map(patch),
      );
      try {
        const res = await api.bulkExchangeMailAction(token, {
          ids: targetIds,
          action: nextFlagged ? "flag" : "unflag",
        });
        setFlaggedCount(res.flaggedCount);
        if (res.syncedToServer === false) {
          showMailToast("Флажок обновлён локально (Exchange недоступен)");
        }
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось обновить флажок");
        await refreshPreservingPage(token, mailFolder);
      }
    },
    [
      token,
      mailFolder,
      refreshPreservingPage,
      showMailToast,
      setSelectedMailMessage,
      setSelectedMailThread,
      setMailMessages,
      setFlaggedCount,
      setWorkspaceError,
    ],
  );

  const handleBulkMailAction = useCallback(
    async (
      ids: string[],
      action: BulkExchangeMailAction,
      targetFolder?: ExchangeMailFolder,
      threadKeys?: string[],
    ) => {
      if (!token || ids.length === 0) return;
      const fallbackFolder =
        mailFolder !== "all" && mailFolder !== "flagged" ? mailFolder : "inbox";
      try {
        const res = await api.bulkExchangeMailAction(token, {
          ids,
          threadKeys,
          scopeFolder: mailFolder,
          action,
          targetFolder,
        });
        setUnreadInboxCount(res.unreadInboxCount);
        setFlaggedCount(res.flaggedCount);
        if (
          selectedMailMessage &&
          (ids.includes(selectedMailMessage.id) ||
            threadKeys?.includes(selectedMailMessage.threadKey)) &&
          (action === "delete" || action === "move")
        ) {
          setSelectedMailMessage(null);
          setSelectedMailThread([]);
        }
        await refreshPreservingPage(token, mailFolder);
        const destName = resolveMailFolderName(mailFolders, targetFolder);
        const canUndoSoftDelete = action === "delete" && mailFolder !== "deleteditems";
        const canUndoMove = action === "move" && Boolean(targetFolder);
        const movedSnapshot = res.movedItems ?? [];
        const undoFn =
          canUndoSoftDelete || canUndoMove
            ? async () => {
                if (movedSnapshot.length > 0) {
                  await Promise.all(
                    movedSnapshot.map((s) =>
                      api.moveExchangeMailMessage(token, s.id, s.prevFolder),
                    ),
                  );
                } else {
                  await api.bulkExchangeMailAction(token, {
                    ids,
                    threadKeys,
                    scopeFolder: mailFolder,
                    action: "move",
                    targetFolder: fallbackFolder,
                  });
                }
                await refreshPreservingPage(token, mailFolder);
              }
            : undefined;
        showMailToast(
          formatBulkMailToastLabel({
            action,
            mailFolder,
            updatedCount: res.updatedCount,
            destName,
            syncedToServer: res.syncedToServer,
          }),
          undoFn,
        );
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось выполнить действие");
      }
    },
    [
      token,
      selectedMailMessage,
      mailFolder,
      mailFolders,
      refreshPreservingPage,
      showMailToast,
      setUnreadInboxCount,
      setFlaggedCount,
      setSelectedMailMessage,
      setSelectedMailThread,
      setWorkspaceError,
    ],
  );

  const handleMoveMessages = useCallback(
    async (messages: ExchangeMailMessageDTO[], targetFolder: ExchangeMailFolder) => {
      if (!token || messages.length === 0) return;
      const snapshot = messages.map((m) => ({ id: m.id, folder: m.folder }));
      const ids = snapshot.map((s) => s.id);
      try {
        const res = await api.bulkExchangeMailAction(token, { ids, action: "move", targetFolder });
        if (
          selectedMailMessage &&
          ids.includes(selectedMailMessage.id) &&
          mailFolder !== targetFolder
        ) {
          setSelectedMailMessage(null);
          setSelectedMailThread([]);
        }
        await refreshPreservingPage(token, mailFolder);
        const destName = resolveMailFolderName(mailFolders, targetFolder);
        const suffix = res.syncedToServer === false ? " (локально: Exchange недоступен)" : "";
        showMailToast(`Перемещено в «${destName}»${suffix}`, async () => {
          await Promise.all(
            snapshot.map((s) => api.moveExchangeMailMessage(token, s.id, s.folder)),
          );
          await refreshPreservingPage(token, mailFolder);
        });
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось переместить");
      }
    },
    [
      token,
      selectedMailMessage,
      mailFolder,
      mailFolders,
      refreshPreservingPage,
      showMailToast,
      setSelectedMailMessage,
      setSelectedMailThread,
      setWorkspaceError,
    ],
  );

  const handleDeleteMessages = useCallback(
    async (messages: ExchangeMailMessageDTO[]) => {
      if (!token || messages.length === 0) return;
      const snapshot = messages.map((m) => ({ id: m.id, folder: m.folder }));
      const ids = snapshot.map((s) => s.id);
      const isHard = messages.every((m) => m.folder === "deleteditems");
      try {
        const res = await api.bulkExchangeMailAction(token, { ids, action: "delete" });
        if (selectedMailMessage && ids.includes(selectedMailMessage.id)) {
          setSelectedMailMessage(null);
          setSelectedMailThread([]);
        } else {
          const idSet = new Set(ids);
          setSelectedMailThread((prev) => prev.filter((m) => !idSet.has(m.id)));
        }
        await refreshPreservingPage(token, mailFolder);
        const suffix = res.syncedToServer === false ? " (локально: Exchange недоступен)" : "";
        showMailToast(
          `${isHard ? "Удалено навсегда" : "Перемещено в Удалённые"}${suffix}`,
          isHard
            ? undefined
            : async () => {
                await Promise.all(
                  snapshot.map((s) => api.moveExchangeMailMessage(token, s.id, s.folder)),
                );
                await refreshPreservingPage(token, mailFolder);
              },
        );
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось удалить");
      }
    },
    [
      token,
      selectedMailMessage,
      mailFolder,
      refreshPreservingPage,
      showMailToast,
      setSelectedMailMessage,
      setSelectedMailThread,
      setWorkspaceError,
    ],
  );

  const handleSendExchangeMail = useCallback(
    async (
      payload: SendExchangeMailInput,
      opts?: { silent?: boolean },
    ): Promise<{ id?: string; message?: ExchangeMailMessageDTO | null } | undefined> => {
      const silent = Boolean(opts?.silent);
      if (!token || (!silent && mailSending)) return;
      const delaySec =
        payload.saveAsDraft || payload.scheduledAt ? 0 : (mailSettings.undoSendSeconds ?? 0);
      const executeSend = async () => {
        if (!silent) setMailSending(true);
        try {
          const res = await api.sendExchangeMail(token, payload);
          if (!silent) {
            await refreshPreservingPage(token, mailFolder);
            if (
              res.message &&
              selectedMailMessage &&
              res.message.threadKey === selectedMailMessage.threadKey
            ) {
              const threadRes = await api
                .getExchangeMailThread(token, {
                  threadKey: selectedMailMessage.threadKey,
                  conversationId: selectedMailMessage.conversationId ?? undefined,
                  scopeFolder: mailFolder,
                })
                .catch(() => null);
              if (threadRes) setSelectedMailThread(threadRes.messages);
            }
            showMailToast(
              res.scheduled
                ? `Отправка запланирована на ${new Date(res.scheduled.scheduledAt).toLocaleString("ru-RU", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}`
                : payload.saveAsDraft
                  ? "Сохранено в черновики"
                  : "Письмо отправлено",
            );
          }
          return { id: res.message?.id, message: res.message };
        } finally {
          if (!silent) setMailSending(false);
        }
      };

      if (delaySec > 0) {
        let cancelled = false;
        const sendId = Date.now() + Math.floor(Math.random() * 1000);
        const beforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
        window.addEventListener("beforeunload", beforeUnload);
        const cleanup = () => {
          window.removeEventListener("beforeunload", beforeUnload);
          pendingSendsRef.current = pendingSendsRef.current.filter((t) => t.id !== sendId);
          setPendingSendToast(pendingSendsRef.current[pendingSendsRef.current.length - 1] ?? null);
        };
        const timer = window.setTimeout(() => {
          cleanup();
          if (cancelled) return;
          void executeSend().catch((err) => {
            setWorkspaceError(err instanceof Error ? err.message : "Не удалось отправить письмо");
            setMailComposeInitial(restoreComposeInitialFromPayload(payload));
            setMailComposeOpen(true);
          });
        }, delaySec * 1000);
        const cancel = () => {
          cancelled = true;
          window.clearTimeout(timer);
          window.removeEventListener("beforeunload", beforeUnload);
        };
        const toast = {
          id: sendId,
          label: "Отправка письма...",
          expiresAt: Date.now() + delaySec * 1000,
          cancel,
          undo: async () => {
            cancel();
            cleanup();
            setMailComposeInitial(restoreComposeInitialFromPayload(payload));
            setMailComposeOpen(true);
          },
        };
        pendingSendsRef.current = [...pendingSendsRef.current, toast];
        setPendingSendToast(toast);
        return;
      }
      return executeSend();
    },
    [
      token,
      mailSending,
      mailSettings.undoSendSeconds,
      refreshPreservingPage,
      mailFolder,
      selectedMailMessage,
      showMailToast,
      setPendingSendToast,
      setMailSending,
      setSelectedMailThread,
      setMailComposeInitial,
      setMailComposeOpen,
      setWorkspaceError,
    ],
  );

  const handleQuickReply = useCallback(
    async (payload: {
      targetMessage: ExchangeMailMessageDTO;
      mode: "reply" | "reply_all";
      bodyText: string;
      attachments: SendExchangeMailAttachmentInput[];
    }) => {
      const myEmail = exchangeAccount?.email || user?.email || "";
      await handleSendExchangeMail(
        buildQuickReplySendPayload({ ...payload, myEmail, mailSettings }),
      );
    },
    [exchangeAccount?.email, user?.email, mailSettings, handleSendExchangeMail],
  );

  return {
    handleToggleMailRead,
    handleMarkThreadRead,
    handleToggleMailFlag,
    handleToggleThreadFlag,
    handleBulkMailAction,
    handleMoveMessages,
    handleDeleteMessages,
    handleSendExchangeMail,
    handleQuickReply,
    cancelAllPendingSends,
  };
}
