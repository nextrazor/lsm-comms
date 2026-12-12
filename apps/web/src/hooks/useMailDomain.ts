import {
  DEFAULT_EXCHANGE_MAIL_SETTINGS,
  type ExchangeAccountDTO,
  type ExchangeMailFolder,
  type ExchangeMailFolderDTO,
  type ExchangeMailMessageDTO,
  type ExchangeMailSettingsDTO,
  type PublicUser,
  type SendExchangeMailInput,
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
import type { MeetingModalDraft } from "./useCalendarDomain";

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
  const [exchangeSyncing, setExchangeSyncing] = useState(false);
  const [mailFolder, setMailFolder] = useState<ExchangeMailFolder>("inbox");
  const [mailFolders, setMailFolders] = useState<ExchangeMailFolderDTO[]>([]);
  const [mailSearch, setMailSearch] = useState("");
  const [mailMessages, setMailMessages] = useState<ExchangeMailMessageDTO[]>([]);
  const [unreadInboxCount, setUnreadInboxCount] = useState(0);
  const [mailLoading, setMailLoading] = useState(false);
  const [mailSyncing, setMailSyncing] = useState(false);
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

  const mailSettings: ExchangeMailSettingsDTO =
    exchangeAccount?.mailSettings ?? DEFAULT_EXCHANGE_MAIL_SETTINGS;
  const mailSelectReqIdRef = useRef(0);
  const mailRefreshArgsRef = useRef({ folder: mailFolder, search: mailSearch });
  useEffect(() => {
    mailRefreshArgsRef.current = { folder: mailFolder, search: mailSearch };
  }, [mailFolder, mailSearch]);

  const refreshExchangeAccount = useCallback(
    async (authToken: string) => {
      try {
        const res = await api.getExchangeAccount(authToken);
        setExchangeAccount(res.account);
        if (res.account?.status === "connected" && effectiveNavRef.current !== "mail") {
          void api
            .listExchangeMail(authToken, { folder: "inbox" })
            .then((r) => setUnreadInboxCount(r.unreadInboxCount))
            .catch(() => {});
        }
      } catch {
        /* ignore */
      }
    },
    [effectiveNavRef],
  );

  const refreshMail = useCallback(
    async (authToken: string, folder: ExchangeMailFolder, q?: string) => {
      setMailLoading(true);
      try {
        const [res, foldersRes] = await Promise.all([
          api.listExchangeMail(authToken, { folder, q }),
          api.listExchangeMailFolders(authToken).catch(() => null),
        ]);
        setMailMessages(res.messages);
        setUnreadInboxCount(res.unreadInboxCount);
        if (foldersRes) setMailFolders(foldersRes.folders);
        setSelectedMailMessage((prev) =>
          !prev ? null : (res.messages.find((m) => m.id === prev.id) ?? prev),
        );
      } catch {
        /* ignore */
      } finally {
        setMailLoading(false);
      }
    },
    [],
  );

  const exchangeStatus = exchangeAccount?.status;
  useEffect(() => {
    if (!token || !user || isExternalUser || effectiveNav !== "mail") return;
    if (directoryUsers.length === 0) void loadDirectoryUsers(token);
    if (!exchangeStatus || exchangeStatus === "disconnected") return;
    const trimmed = mailSearch.trim();
    const timer = window.setTimeout(
      () => {
        void refreshMail(token, mailFolder, trimmed || undefined);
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
    refreshMail,
    directoryUsers.length,
    loadDirectoryUsers,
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

  const handleSelectMailMessage = useCallback(
    async (msg: ExchangeMailMessageDTO) => {
      if (!token) return;
      const reqId = ++mailSelectReqIdRef.current;
      setMailComposeOpen(false);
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
        if (mailSettings.markReadOnOpen && !latest.isRead) {
          const readRes = await api.markExchangeMailRead(token, msg.id, true);
          if (reqId !== mailSelectReqIdRef.current) return;
          latest = readRes.message;
          thread = thread.map((m) => (m.id === msg.id ? readRes.message : m));
          setSelectedMailMessage(latest);
          setSelectedMailThread(thread);
          setMailMessages((prev) => prev.map((m) => (m.id === msg.id ? readRes.message : m)));
          if (latest.folder === "inbox") setUnreadInboxCount((c) => Math.max(0, c - 1));
          setMailFolders((prev) =>
            prev.map((f) =>
              f.id === latest.folder ? { ...f, unreadCount: Math.max(0, f.unreadCount - 1) } : f,
            ),
          );
        }
      } catch {
        /* keep preview */
      } finally {
        if (reqId === mailSelectReqIdRef.current) setMailThreadLoading(false);
      }
    },
    [token, mailSettings.markReadOnOpen],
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
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось обновить статус письма");
      }
    },
    [token, selectedMailMessage?.id, setWorkspaceError],
  );

  const handleCreateMailFolder = useCallback(
    async (name: string) => {
      if (!token) return;
      const res = await api.createExchangeMailFolder(token, name);
      setMailFolders((prev) => [...prev, res.folder]);
    },
    [token],
  );

  const handleRenameMailFolder = useCallback(
    async (folderKey: string, name: string) => {
      if (!token) return;
      await api.renameExchangeMailFolder(token, folderKey, name);
      setMailFolders((prev) => prev.map((f) => (f.id === folderKey ? { ...f, name } : f)));
    },
    [token],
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
      );
    },
    [token, mailFolder, mailSearch, refreshMail],
  );

  const handleMoveMailMessage = useCallback(
    async (msg: ExchangeMailMessageDTO, targetFolder: ExchangeMailFolder) => {
      if (!token) return;
      try {
        await api.moveExchangeMailMessage(token, msg.id, targetFolder);
        setSelectedMailThread((prev) =>
          prev.map((m) => (m.id === msg.id ? { ...m, folder: targetFolder } : m)),
        );
        if (selectedMailMessage?.id === msg.id && mailFolder !== targetFolder) {
          setSelectedMailMessage(null);
          setSelectedMailThread([]);
        }
        await refreshMail(token, mailFolder, mailSearch.trim() || undefined);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось переместить письмо");
      }
    },
    [token, selectedMailMessage?.id, mailFolder, mailSearch, refreshMail, setWorkspaceError],
  );

  const handleDeleteMailMessage = useCallback(
    async (msg: ExchangeMailMessageDTO) => {
      if (!token) return;
      try {
        await api.deleteExchangeMailMessage(token, msg.id);
        if (selectedMailMessage?.id === msg.id) {
          setSelectedMailMessage(null);
          setSelectedMailThread([]);
        } else setSelectedMailThread((prev) => prev.filter((m) => m.id !== msg.id));
        await refreshMail(token, mailFolder, mailSearch.trim() || undefined);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Не удалось удалить письмо");
      }
    },
    [token, selectedMailMessage?.id, mailFolder, mailSearch, refreshMail, setWorkspaceError],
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

  const handleToggleGroupByConversation = useCallback(() => {
    void handleSaveMailSettings({
      ...mailSettings,
      groupByConversation: !mailSettings.groupByConversation,
    });
  }, [handleSaveMailSettings, mailSettings]);

  const handleSendExchangeMail = useCallback(
    async (payload: SendExchangeMailInput) => {
      if (!token || mailSending) return;
      setMailSending(true);
      try {
        const res = await api.sendExchangeMail(token, payload);
        await refreshMail(token, mailFolder, mailSearch.trim() || undefined);
        if (
          res.message &&
          selectedMailMessage &&
          res.message.threadKey === selectedMailMessage.threadKey
        ) {
          const threadRes = await api
            .getExchangeMailThread(token, {
              threadKey: selectedMailMessage.threadKey,
              conversationId: selectedMailMessage.conversationId ?? undefined,
            })
            .catch(() => null);
          if (threadRes) setSelectedMailThread(threadRes.messages);
        }
      } finally {
        setMailSending(false);
      }
    },
    [token, mailSending, refreshMail, mailFolder, mailSearch, selectedMailMessage],
  );

  const handleReplyToMail = useCallback(
    (msg: ExchangeMailMessageDTO, mode: "reply" | "reply_all" | "forward") => {
      if (token && !isExternalUser && directoryUsers.length === 0) void loadDirectoryUsers(token);
      const myEmail = (exchangeAccount?.email || user?.email || "").toLowerCase();
      const dedupe = (list: string[]) => {
        const seen = new Set<string>();
        const out: string[] = [];
        for (const raw of list) {
          const c = raw.trim();
          if (c && !seen.has(c.toLowerCase())) {
            seen.add(c.toLowerCase());
            out.push(c);
          }
        }
        return out;
      };
      let to: string[] = [];
      let cc: string[] = [];
      let subject = msg.subject;
      if (mode === "forward") {
        subject = /^(?:fwd|fw|пересл):/i.test(msg.subject) ? msg.subject : `Fwd: ${msg.subject}`;
      } else {
        subject = /^re:/i.test(msg.subject) ? msg.subject : `Re: ${msg.subject}`;
        const sender = msg.fromEmail || "";
        if (mode === "reply") {
          to =
            sender && sender.toLowerCase() !== myEmail
              ? [sender]
              : dedupe(msg.toRecipients.map((r) => r.email));
        } else {
          to = dedupe(
            [...(sender ? [sender] : []), ...msg.toRecipients.map((r) => r.email)].filter(
              (e) => e.toLowerCase() !== myEmail,
            ),
          );
          const toLower = new Set(to.map((e) => e.toLowerCase()));
          cc = dedupe(
            msg.ccRecipients
              .map((r) => r.email)
              .filter((e) => e.toLowerCase() !== myEmail && !toLower.has(e.toLowerCase())),
          );
          if (to.length === 0 && sender) to = [sender];
        }
      }
      const headerLabel = mode === "forward" ? "Пересылаемое сообщение" : "Исходное сообщение";
      const quotedText = [
        `--- ${headerLabel} ---`,
        `От: ${msg.fromName ? `${msg.fromName} <${msg.fromEmail || ""}>` : msg.fromEmail || ""}`,
        `Дата: ${new Date(msg.receivedAt).toLocaleString("ru-RU")}`,
        `Тема: ${msg.subject}`,
        ...(msg.toRecipients.length > 0
          ? [`Кому: ${msg.toRecipients.map((r) => r.email).join(", ")}`]
          : []),
        "",
        msg.bodyText || msg.bodyPreview || "",
      ].join("\n");
      setMailComposeInitial({
        mode,
        to,
        cc,
        bcc: [],
        subject,
        body: "",
        quotedHtml: msg.bodyHtml,
        quotedText,
        replyToMessageId: msg.id,
      });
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
      const candidateEmails = new Set(
        [
          msg.fromEmail,
          ...msg.toRecipients.map((r) => r.email),
          ...msg.ccRecipients.map((r) => r.email),
        ]
          .filter((e): e is string => Boolean(e))
          .map((e) => e.toLowerCase()),
      );
      const matchedIds = directoryUsers
        .filter((u) => u.id !== user?.id && u.email && candidateEmails.has(u.email.toLowerCase()))
        .map((u) => u.id);
      openMeetingDraft({
        title: msg.subject.replace(/^(re|fwd):\s*/i, "").slice(0, 120),
        description: msg.bodyPreview ? `По письму: ${msg.bodyPreview}` : undefined,
        participantIds: matchedIds,
      });
    },
    [token, isExternalUser, directoryUsers, loadDirectoryUsers, user?.id, openMeetingDraft],
  );

  const resetMailState = useCallback(() => {
    setExchangeAccount(null);
    setExchangeModalOpen(false);
    setMailMessages([]);
    setMailFolders([]);
    setSelectedMailMessage(null);
    setSelectedMailThread([]);
    setUnreadInboxCount(0);
    setMailComposeOpen(false);
    setMailSettingsOpen(false);
  }, []);

  return {
    exchangeAccount,
    setExchangeAccount,
    exchangeModalOpen,
    setExchangeModalOpen,
    exchangeModalTab,
    setExchangeModalTab,
    exchangeSyncing,
    mailFolder,
    setMailFolder,
    mailFolders,
    mailSearch,
    setMailSearch,
    mailMessages,
    setMailMessages,
    unreadInboxCount,
    setUnreadInboxCount,
    mailLoading,
    mailSyncing,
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
    mailRefreshArgsRef,
    refreshExchangeAccount,
    refreshMail,
    handleSyncExchangeCalendarNow,
    handleSyncExchangeMailNow,
    handleSelectMailMessage,
    handleToggleMailRead,
    handleCreateMailFolder,
    handleRenameMailFolder,
    handleDeleteMailFolder,
    handleMoveMailMessage,
    handleDeleteMailMessage,
    handleSaveMailSettings,
    handleToggleGroupByConversation,
    handleSendExchangeMail,
    handleReplyToMail,
    handleComposeToEmail,
    handleScheduleMeetingFromMail,
    resetMailState,
  };
}
