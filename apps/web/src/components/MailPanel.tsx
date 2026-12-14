import {
  type BulkExchangeMailAction,
  DEFAULT_EXCHANGE_MAIL_SETTINGS,
  type ExchangeAccountDTO,
  type ExchangeContactDTO,
  type ExchangeEmailAddressDTO,
  type ExchangeMailAttachmentDTO,
  type ExchangeMailFilter,
  type ExchangeMailFolder,
  type ExchangeMailFolderDTO,
  type ExchangeMailImportance,
  type ExchangeMailInviteInfoDTO,
  type ExchangeMailMessageDTO,
  type ExchangeMailSettingsDTO,
  type ExchangeMailSort,
  type ExchangeOofSettingsDTO,
  type ExchangeScheduledMailDTO,
  type ForwardExchangeMailAttachmentRef,
  type PublicUser,
  type SendExchangeMailAttachmentInput,
  type SendExchangeMailInput,
} from "@lsm/shared/client";
import { Mail, Maximize2, PenSquare, RotateCcw, Server, X } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { MailUndoToast } from "../hooks/useMailDomain";
import { getOpenModalCount } from "../lib/useModalA11y";
import { EmptyState } from "./EmptyState";
import { MailComposeView } from "./mail/MailComposeView";
import { MailFolderRail } from "./mail/MailFolderRail";
import type { QuickReplyTransferDraft } from "./mail/MailInlineQuickReply";
import { MailMessageList } from "./mail/MailMessageList";
import { MailShortcutsModal } from "./mail/MailShortcutsModal";
import { MailThreadReader } from "./mail/MailThreadReader";
import { groupMailMessagesIntoThreads } from "./mail/mailThreading";
import { Modal } from "./ui/Primitives";

const MailSettingsModal = lazy(() =>
  import("./mail/MailSettingsModal").then((m) => ({ default: m.MailSettingsModal })),
);

export interface MailComposeInitial {
  mode?: "new" | "reply" | "reply_all" | "forward";
  draftId?: string;
  to?: string[];
  cc?: string[];
  bcc?: string[];
  subject?: string;
  body?: string;
  bodyHtml?: string | null;
  importance?: ExchangeMailImportance;
  requestReadReceipt?: boolean;
  attachments?: Array<SendExchangeMailAttachmentInput & { size: number }>;
  existingAttachments?: Array<ForwardExchangeMailAttachmentRef & { size: number }>;
  quotedHtml?: string | null;
  quotedText?: string | null;
  replyToMessageId?: string;
}

export interface MailPanelProps {
  account: ExchangeAccountDTO | null;
  folder: ExchangeMailFolder;
  folders: ExchangeMailFolderDTO[];
  messages: ExchangeMailMessageDTO[];
  threadCounts: Record<string, number>;
  totalCount: number;
  remoteTotalCount: number | null;
  hasMore: boolean;
  hasMoreOnServer: boolean;
  loading: boolean;
  loadingMore: boolean;
  loadError?: string | null;
  onRetryLoad?: () => void;
  searchingServer?: boolean;
  syncing: boolean;
  unreadInboxCount: number;
  flaggedCount: number;
  searchQuery: string;
  searchAllFolders: boolean;
  onSearchChange: (q: string) => void;
  onToggleSearchAllFolders: () => void;
  onSearchServer?: () => Promise<void>;
  filter: ExchangeMailFilter;
  onFilterChange: (f: ExchangeMailFilter) => void;
  sort: ExchangeMailSort;
  onSortChange: (s: ExchangeMailSort) => void;
  selectedMessage: ExchangeMailMessageDTO | null;
  threadMessages: ExchangeMailMessageDTO[];
  threadLoading?: boolean;
  contacts: PublicUser[];
  mailSettings: ExchangeMailSettingsDTO;
  mailSettingsOpen: boolean;
  mailSettingsSaving?: boolean;
  onOpenMailSettings: () => void;
  onCloseMailSettings: () => void;
  onSaveMailSettings: (next: ExchangeMailSettingsDTO) => Promise<void>;
  onFolderChange: (folder: ExchangeMailFolder) => void;
  onCreateFolder: (name: string) => Promise<void>;
  onRenameFolder: (folderKey: string, name: string) => Promise<void>;
  onDeleteFolder: (folderKey: string) => Promise<void>;
  onToggleGroupByConversation: () => void;
  onSelectMessage: (msg: ExchangeMailMessageDTO) => void;
  onLoadMore: () => Promise<void>;
  onSyncMail: () => void;
  composeOpen: boolean;
  composeInitial?: MailComposeInitial | null;
  sending: boolean;
  onOpenCompose: () => void;
  onCloseCompose: () => void;
  onSendMail: (
    payload: SendExchangeMailInput,
    opts?: { silent?: boolean },
  ) => Promise<{ id?: string; message?: ExchangeMailMessageDTO | null } | undefined>;
  onQuickReply: (opts: {
    targetMessage: ExchangeMailMessageDTO;
    mode: "reply" | "reply_all";
    bodyText: string;
    attachments: SendExchangeMailAttachmentInput[];
  }) => Promise<void>;
  onReply: (
    msg: ExchangeMailMessageDTO,
    mode: "reply" | "reply_all" | "forward",
    carryOver?: QuickReplyTransferDraft,
  ) => void;
  onOpenDraftInCompose: (msg: ExchangeMailMessageDTO) => void;
  onComposeToEmail: (email: string) => void;
  onToggleRead: (msg: ExchangeMailMessageDTO) => void;
  onMarkThreadRead: (msg: ExchangeMailMessageDTO, isRead: boolean) => void;
  onToggleFlag: (msg: ExchangeMailMessageDTO) => void;
  onToggleThreadFlag: (messages: ExchangeMailMessageDTO[], nextFlagged: boolean) => void;
  onBulkAction: (
    ids: string[],
    action: BulkExchangeMailAction,
    targetFolder?: ExchangeMailFolder,
    threadKeys?: string[],
  ) => Promise<void>;
  onMoveMessages: (
    messages: ExchangeMailMessageDTO[],
    targetFolder: ExchangeMailFolder,
  ) => Promise<void>;
  onDeleteMessages: (messages: ExchangeMailMessageDTO[]) => Promise<void>;
  onMarkFolderAllRead: () => Promise<void>;
  onEmptyFolder: (folder: "deleteditems" | "junkemail") => Promise<void>;
  onScheduleMeetingFromMail: (msg: ExchangeMailMessageDTO) => void;
  onOpenExchangeSettings: () => void;
  getAttachmentUrl: (messageId: string, attachmentId: string, download?: boolean) => string;
  onSearchGal?: (q: string) => Promise<ExchangeContactDTO[]>;
  onLoadOof?: () => Promise<ExchangeOofSettingsDTO>;
  onSaveOof?: (next: ExchangeOofSettingsDTO) => Promise<void>;
  onLoadInviteInfo?: (
    messageId: string,
    attachmentId: string,
  ) => Promise<ExchangeMailInviteInfoDTO | null>;
  onRsvpInvite?: (messageId: string, response: "accept" | "tentative" | "decline") => Promise<void>;
  onLoadHeaders?: (messageId: string) => Promise<Array<{ name: string; value: string }>>;
  onDownloadEml?: (msg: ExchangeMailMessageDTO) => Promise<void>;
  onSetCategories?: (msg: ExchangeMailMessageDTO, categories: string[]) => Promise<void>;
  scheduledMail?: ExchangeScheduledMailDTO[];
  onCancelScheduledMail?: (id: string) => Promise<void>;
  onTrustImageSender?: (email: string) => void;
  onDownloadAttachment?: (messageId: string, att: ExchangeMailAttachmentDTO) => Promise<void>;
  onFetchAttachmentBlobUrl?: (
    messageId: string,
    att: ExchangeMailAttachmentDTO,
  ) => Promise<string | null>;
  undoToast: MailUndoToast | null;
  onDismissUndoToast: () => void;
}

export function MailPanel({
  account,
  folder,
  folders,
  messages,
  threadCounts,
  totalCount,
  remoteTotalCount,
  hasMore,
  hasMoreOnServer,
  loading,
  loadingMore,
  loadError = null,
  onRetryLoad,
  searchingServer = false,
  syncing,
  unreadInboxCount,
  flaggedCount,
  searchQuery,
  searchAllFolders,
  onSearchChange,
  onToggleSearchAllFolders,
  onSearchServer,
  filter,
  onFilterChange,
  sort,
  onSortChange,
  selectedMessage,
  threadMessages,
  threadLoading = false,
  contacts,
  mailSettings = DEFAULT_EXCHANGE_MAIL_SETTINGS,
  mailSettingsOpen,
  mailSettingsSaving = false,
  onOpenMailSettings,
  onCloseMailSettings,
  onSaveMailSettings,
  onFolderChange,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onToggleGroupByConversation,
  onSelectMessage,
  onLoadMore,
  onSyncMail,
  composeOpen,
  composeInitial,
  sending,
  onOpenCompose,
  onCloseCompose,
  onSendMail,
  onQuickReply,
  onReply,
  onOpenDraftInCompose,
  onComposeToEmail,
  onToggleRead,
  onMarkThreadRead,
  onToggleFlag,
  onToggleThreadFlag,
  onBulkAction,
  onMoveMessages,
  onDeleteMessages,
  onMarkFolderAllRead,
  onEmptyFolder,
  onScheduleMeetingFromMail,
  onOpenExchangeSettings,
  getAttachmentUrl,
  onSearchGal,
  onLoadOof,
  onSaveOof,
  onLoadInviteInfo,
  onRsvpInvite,
  onLoadHeaders,
  onDownloadEml,
  onSetCategories,
  scheduledMail = [],
  onCancelScheduledMail,
  onTrustImageSender,
  onDownloadAttachment,
  onFetchAttachmentBlobUrl,
  undoToast,
  onDismissUndoToast,
}: MailPanelProps) {
  const [mobileFolderDrawerOpen, setMobileFolderDrawerOpen] = useState(false);
  const [mobileDetailVisible, setMobileDetailVisible] = useState(false);
  const [folderRailCollapsed, setFolderRailCollapsed] = useState(false);
  const [composeMinimized, setComposeMinimized] = useState(false);
  const [composeDraftInfo, setComposeDraftInfo] = useState({
    dirty: false,
    subject: "Новое письмо",
  });
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [pendingHardDelete, setPendingHardDelete] = useState<
    | { kind: "messages"; targets: ExchangeMailMessageDTO[] }
    | { kind: "bulk"; ids: string[]; threadKeys?: string[] }
    | null
  >(null);
  const [toastNow, setToastNow] = useState(() => Date.now());
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const openOrRestoreCompose = () => {
    if (composeOpen && composeMinimized) {
      setComposeMinimized(false);
      setMobileDetailVisible(true);
    } else {
      onOpenCompose();
    }
  };

  useEffect(() => {
    if (!undoToast?.id || !undoToast.expiresAt) return;
    setToastNow(Date.now());
    const id = window.setInterval(() => setToastNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [undoToast?.id, undoToast?.expiresAt]);

  const recentContacts = useMemo<ExchangeEmailAddressDTO[]>(() => {
    const map = new Map<string, ExchangeEmailAddressDTO>();
    for (const m of messages) {
      if (m.fromEmail && !map.has(m.fromEmail.toLowerCase())) {
        map.set(m.fromEmail.toLowerCase(), { name: m.fromName || m.fromEmail, email: m.fromEmail });
      }
      for (const r of [...m.toRecipients, ...m.ccRecipients]) {
        if (r.email && !map.has(r.email.toLowerCase())) map.set(r.email.toLowerCase(), r);
      }
    }
    return [...map.values()];
  }, [messages]);

  // Navigable items match the visual list (grouped threads or flat messages) so J/K never sticks
  const navigableMessages = useMemo(() => {
    if (mailSettings.groupByConversation) {
      return groupMailMessagesIntoThreads(messages, sort).map((g) => g.latest);
    }
    return messages;
  }, [mailSettings.groupByConversation, messages, sort]);

  const activeThreadMessages = useMemo(
    () =>
      !selectedMessage
        ? []
        : mailSettings.groupByConversation && threadMessages.length > 0
          ? threadMessages
          : [selectedMessage],
    [selectedMessage, threadMessages, mailSettings.groupByConversation],
  );

  const requestDeleteMessages = (targets: ExchangeMailMessageDTO[]) => {
    if (targets.length === 0) return;
    if (targets.some((m) => m.folder === "deleteditems")) {
      setPendingHardDelete({ kind: "messages", targets });
    } else {
      void onDeleteMessages(targets);
    }
  };

  const handleGuardedBulkAction = async (
    ids: string[],
    action: BulkExchangeMailAction,
    targetFolder?: ExchangeMailFolder,
    threadKeys?: string[],
  ) => {
    if (action === "delete") {
      const hasDeleted =
        folder === "deleteditems" ||
        messages.some((m) => ids.includes(m.id) && m.folder === "deleteditems");
      if (hasDeleted) {
        setPendingHardDelete({ kind: "bulk", ids, threadKeys });
        return;
      }
    }
    await onBulkAction(ids, action, targetFolder, threadKeys);
  };

  const prevComposeInitialRef = useRef(composeInitial);
  useEffect(() => {
    const initialChanged = prevComposeInitialRef.current !== composeInitial;
    prevComposeInitialRef.current = composeInitial;
    if (composeOpen || initialChanged) {
      if (composeOpen) {
        setMobileDetailVisible(true);
        setComposeMinimized(false);
      } else {
        setComposeMinimized(false);
        setComposeDraftInfo({ dirty: false, subject: "Новое письмо" });
      }
    }
  }, [composeOpen, composeInitial]);

  const onKeyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  onKeyRef.current = (e: KeyboardEvent) => {
    if (!account || account.status === "disconnected") return;
    if (
      (composeOpen && !composeMinimized) ||
      shortcutsOpen ||
      pendingHardDelete !== null ||
      getOpenModalCount() > 0
    )
      return;
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === "?" || (e.shiftKey && e.code === "Slash")) {
      e.preventDefault();
      setShortcutsOpen(true);
      return;
    }
    if (e.shiftKey) return;

    if (e.code === "Slash") {
      e.preventDefault();
      searchInputRef.current?.focus();
    } else if (e.code === "KeyC") {
      e.preventDefault();
      openOrRestoreCompose();
    } else if ((e.code === "KeyJ" || e.code === "KeyK") && navigableMessages.length > 0) {
      e.preventDefault();
      const curIdx = selectedMessage
        ? navigableMessages.findIndex(
            (m) =>
              m.id === selectedMessage.id ||
              (mailSettings.groupByConversation && m.threadKey === selectedMessage.threadKey),
          )
        : -1;
      const nextIdx =
        e.code === "KeyJ"
          ? Math.min(navigableMessages.length - 1, curIdx + 1)
          : Math.max(0, curIdx <= 0 ? 0 : curIdx - 1);
      const nextMsg = navigableMessages[nextIdx];
      if (nextMsg) {
        onSelectMessage(nextMsg);
        document
          .querySelector(`[data-testid="mail-row-${nextMsg.id}"]`)
          ?.scrollIntoView({ block: "nearest" });
      }
    } else if (selectedMessage) {
      const latest = activeThreadMessages[activeThreadMessages.length - 1] ?? selectedMessage;
      if (e.code === "KeyS") {
        e.preventDefault();
        const anyFlagged = activeThreadMessages.some((m) => m.isFlagged);
        onToggleThreadFlag(activeThreadMessages, !anyFlagged);
      } else if (e.code === "KeyU") {
        e.preventDefault();
        const anyUnread = activeThreadMessages.some((m) => !m.isRead);
        onMarkThreadRead(latest, anyUnread);
      } else if (e.code === "KeyR") {
        e.preventDefault();
        onReply(latest, "reply");
      } else if (e.code === "KeyA") {
        e.preventDefault();
        onReply(latest, "reply_all");
      } else if (e.code === "KeyF") {
        e.preventDefault();
        onReply(latest, "forward");
      } else if (e.code === "KeyE" && latest.folder !== "archive") {
        e.preventDefault();
        const nonSent =
          folder !== "sentitems" && folder !== "all"
            ? activeThreadMessages.filter((m) => m.folder !== "sentitems")
            : activeThreadMessages;
        void onMoveMessages(nonSent.length > 0 ? nonSent : activeThreadMessages, "archive");
      } else if (e.code === "Delete" || e.code === "Backspace") {
        e.preventDefault();
        const nonSent =
          folder !== "sentitems" && folder !== "all"
            ? activeThreadMessages.filter((m) => m.folder !== "sentitems")
            : activeThreadMessages;
        requestDeleteMessages(nonSent.length > 0 ? nonSent : activeThreadMessages);
      }
    }
  };

  // Layout-independent physical key shortcuts bound once (works on EN & RU keyboards!)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKeyRef.current(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  if (!account || account.status === "disconnected") {
    return (
      <div
        data-testid="mail-panel-unconnected"
        className="flex flex-1 items-center justify-center p-6 bg-canvas"
      >
        <div className="max-w-sm rounded-2xl border border-white/[0.08] bg-surface p-7 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-sky-500/30 bg-sky-500/15 text-sky-400">
            <Mail className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-[15px] font-semibold text-white">Корпоративная почта</h2>
            <p className="text-xs leading-relaxed text-slate-400">
              Подключите учётную запись Exchange, чтобы читать и отправлять письма, работать с
              папками, флагами и назначать встречи прямо в LSM.Comms.
            </p>
          </div>
          <button
            type="button"
            data-testid="mail-connect-exchange-btn"
            onClick={onOpenExchangeSettings}
            className="inline-flex h-9 items-center gap-2 rounded-xl bg-accent px-4 text-xs font-semibold text-white hover:bg-accent-hover transition"
          >
            <Server className="h-3.5 w-3.5" />
            Подключить Exchange
          </button>
        </div>
      </div>
    );
  }

  const showDetailOnMobile = mobileDetailVisible && (composeOpen || Boolean(selectedMessage));

  return (
    <div
      data-testid="mail-panel"
      className="relative flex flex-1 min-w-0 w-full min-h-0 overflow-hidden bg-canvas"
    >
      {!folderRailCollapsed && (
        <aside className="hidden lg:flex w-[216px] xl:w-[224px] shrink-0 min-h-0 flex-col border-r border-white/[0.07]">
          <MailFolderRail
            account={account}
            folder={folder}
            folders={folders}
            unreadInboxCount={unreadInboxCount}
            flaggedCount={flaggedCount}
            syncing={syncing}
            onFolderChange={onFolderChange}
            onCreateFolder={onCreateFolder}
            onRenameFolder={onRenameFolder}
            onDeleteFolder={onDeleteFolder}
            onDropMessagesToFolder={(ids, target, tKeys) =>
              target === "flagged"
                ? onBulkAction(ids, "flag", undefined, tKeys)
                : onBulkAction(ids, "move", target, tKeys)
            }
            onSyncMail={onSyncMail}
            onOpenCompose={openOrRestoreCompose}
            onOpenMailSettings={onOpenMailSettings}
            onOpenExchangeSettings={onOpenExchangeSettings}
            scheduledMail={scheduledMail}
            onCancelScheduledMail={onCancelScheduledMail}
          />
        </aside>
      )}

      {mobileFolderDrawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button
            type="button"
            aria-label="Закрыть меню папок"
            onClick={() => setMobileFolderDrawerOpen(false)}
            className="flex-1 bg-black/60 backdrop-blur-[1px]"
          />
          <div className="order-first w-[270px] max-w-[82vw] h-full border-r border-white/10 bg-surface shadow-2xl">
            <MailFolderRail
              account={account}
              folder={folder}
              folders={folders}
              unreadInboxCount={unreadInboxCount}
              flaggedCount={flaggedCount}
              syncing={syncing}
              onFolderChange={onFolderChange}
              onCreateFolder={onCreateFolder}
              onRenameFolder={onRenameFolder}
              onDeleteFolder={onDeleteFolder}
              onSyncMail={onSyncMail}
              onOpenCompose={openOrRestoreCompose}
              onOpenMailSettings={onOpenMailSettings}
              onOpenExchangeSettings={onOpenExchangeSettings}
              scheduledMail={scheduledMail}
              onCancelScheduledMail={onCancelScheduledMail}
              onCloseMobileDrawer={() => setMobileFolderDrawerOpen(false)}
            />
          </div>
        </div>
      )}

      <section
        className={`${
          showDetailOnMobile ? "hidden md:flex" : "flex"
        } w-full md:w-[324px] lg:w-[336px] xl:w-[352px] shrink-0 min-h-0 flex-col border-r border-white/[0.07]`}
      >
        <MailMessageList
          folder={folder}
          folders={folders}
          messages={messages}
          threadCounts={threadCounts}
          totalCount={totalCount}
          remoteTotalCount={remoteTotalCount}
          hasMore={hasMore}
          hasMoreOnServer={hasMoreOnServer}
          loading={loading}
          loadingMore={loadingMore}
          loadError={loadError}
          onRetryLoad={onRetryLoad}
          searchingServer={searchingServer}
          syncing={syncing}
          searchQuery={searchQuery}
          searchAllFolders={searchAllFolders}
          onSearchChange={onSearchChange}
          onToggleSearchAllFolders={onToggleSearchAllFolders}
          onSearchServer={onSearchServer}
          filter={filter}
          onFilterChange={onFilterChange}
          sort={sort}
          onSortChange={onSortChange}
          mailSettings={mailSettings}
          selectedMessageId={selectedMessage?.id ?? null}
          selectedThreadKey={selectedMessage?.threadKey ?? null}
          searchInputRef={searchInputRef}
          folderRailCollapsed={folderRailCollapsed}
          onToggleFolderRail={() => setFolderRailCollapsed((v) => !v)}
          onToggleGroupByConversation={onToggleGroupByConversation}
          onSelectMessage={(m) => {
            const isDraft = folder === "drafts" || m.folder === "drafts";
            if (isDraft && !(composeOpen && !composeMinimized && composeDraftInfo.dirty)) {
              setComposeMinimized(false);
              setMobileDetailVisible(true);
              onOpenDraftInCompose(m);
              return;
            }
            if (composeOpen && !composeMinimized) {
              if (composeDraftInfo.dirty) setComposeMinimized(true);
              else onCloseCompose();
            }
            setMobileDetailVisible(true);
            onSelectMessage(m);
          }}
          onReplyMessage={(m, mode) => {
            setMobileDetailVisible(true);
            onReply(m, mode);
          }}
          onRowBulkAction={handleGuardedBulkAction}
          onMarkFolderAllRead={onMarkFolderAllRead}
          onEmptyFolder={onEmptyFolder}
          onLoadMore={onLoadMore}
          onSyncMail={onSyncMail}
          onOpenCompose={openOrRestoreCompose}
          onOpenMobileFolders={() => setMobileFolderDrawerOpen(true)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />
      </section>

      <section
        className={`${
          showDetailOnMobile ? "flex" : "hidden md:flex"
        } flex-1 min-w-0 min-h-0 overflow-hidden flex-col bg-canvas`}
      >
        {/* Keep MailComposeView mounted while minimized so draft text & attachments are NEVER lost! */}
        {composeOpen && (
          <div className={composeMinimized ? "hidden" : "flex flex-1 min-h-0 flex-col"}>
            <MailComposeView
              account={account}
              initial={composeInitial}
              contacts={contacts}
              recentContacts={recentContacts}
              onSearchGal={onSearchGal}
              mailSettings={mailSettings}
              sending={sending}
              minimized={composeMinimized}
              onMinimize={() => setComposeMinimized(true)}
              onMobileBack={showDetailOnMobile ? () => setMobileDetailVisible(false) : undefined}
              onDraftSummaryChange={setComposeDraftInfo}
              onClose={() => {
                onCloseCompose();
                setMobileDetailVisible(false);
              }}
              onSendMail={onSendMail}
            />
          </div>
        )}

        {(!composeOpen || composeMinimized) &&
          (selectedMessage ? (
            <MailThreadReader
              account={account}
              currentFolder={folder}
              selectedMessage={selectedMessage}
              threadMessages={threadMessages}
              threadLoading={threadLoading}
              folders={folders}
              mailSettings={mailSettings}
              sending={sending}
              getAttachmentUrl={getAttachmentUrl}
              onMobileBack={() => setMobileDetailVisible(false)}
              onReply={onReply}
              onQuickReply={onQuickReply}
              onOpenDraftInCompose={onOpenDraftInCompose}
              onComposeToEmail={onComposeToEmail}
              onToggleRead={onToggleRead}
              onMarkThreadRead={onMarkThreadRead}
              onToggleFlag={onToggleFlag}
              onToggleThreadFlag={onToggleThreadFlag}
              onMoveMessages={onMoveMessages}
              onDeleteMessages={async (targets) => requestDeleteMessages(targets)}
              onScheduleMeetingFromMail={onScheduleMeetingFromMail}
              onLoadInviteInfo={onLoadInviteInfo}
              onRsvpInvite={onRsvpInvite}
              onLoadHeaders={onLoadHeaders}
              onDownloadEml={onDownloadEml}
              onSetCategories={onSetCategories}
              onTrustImageSender={onTrustImageSender}
              onDownloadAttachment={onDownloadAttachment}
              onFetchAttachmentBlobUrl={onFetchAttachmentBlobUrl}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center p-6">
              <EmptyState
                tone="sky"
                icon={<Mail className="h-6 w-6" />}
                title="Корпоративная почта"
                description={"Выберите переписку из списка или создайте новое\u00A0письмо."}
                primaryAction={{
                  label: "Написать письмо",
                  icon: <PenSquare className="h-3.5 w-3.5" />,
                  onClick: openOrRestoreCompose,
                }}
              />
            </div>
          ))}
      </section>

      {composeOpen && composeMinimized && (
        <div
          data-testid="mail-compose-minimized-dock"
          className="fixed bottom-5 right-5 z-30 flex items-center gap-2.5 rounded-2xl border border-sky-500/35 bg-surface-elevated px-3.5 py-2 text-xs text-white shadow-2xl"
        >
          <PenSquare className="h-3.5 w-3.5 shrink-0 text-sky-400" />
          <button
            type="button"
            onClick={() => setComposeMinimized(false)}
            className="max-w-[220px] truncate font-medium hover:text-sky-300 transition"
          >
            Черновик: {composeDraftInfo.subject}
          </button>
          <button
            type="button"
            onClick={() => setComposeMinimized(false)}
            title="Развернуть черновик"
            className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (composeDraftInfo.dirty) {
                setComposeMinimized(false);
                window.requestAnimationFrame(() => {
                  document
                    .querySelector<HTMLButtonElement>('[data-testid="mail-compose-close-btn"]')
                    ?.click();
                });
              } else {
                setComposeMinimized(false);
                onCloseCompose();
              }
            }}
            title="Закрыть черновик"
            className="rounded-lg p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {undoToast && (
        <div
          data-testid="mail-undo-toast"
          className={`fixed left-3 right-3 md:left-auto md:right-5 z-40 flex items-center justify-between md:justify-start gap-3 rounded-xl border border-white/15 bg-surface-elevated px-4 py-2.5 text-xs text-white shadow-2xl ${
            composeOpen && composeMinimized ? "bottom-20 md:bottom-16" : "bottom-20 md:bottom-5"
          }`}
        >
          <span className="tabular-nums">
            {undoToast.label}
            {undoToast.expiresAt
              ? ` (${Math.max(1, Math.ceil((undoToast.expiresAt - toastNow) / 1000))} с)`
              : ""}
          </span>
          {undoToast.undo && (
            <button
              type="button"
              data-testid="mail-undo-btn"
              onClick={() => {
                const fn = undoToast.undo;
                onDismissUndoToast();
                if (fn) void fn();
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-accent-hover transition"
            >
              <RotateCcw className="h-3 w-3" />
              Отменить
            </button>
          )}
          <button
            type="button"
            onClick={onDismissUndoToast}
            aria-label="Закрыть уведомление"
            className="rounded p-0.5 text-slate-400 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <Modal
        open={pendingHardDelete !== null}
        onClose={() => setPendingHardDelete(null)}
        testId="mail-hard-delete-confirm-modal"
        ariaLabel="Удалить навсегда"
        size="sm"
        title="Удалить навсегда?"
        footer={
          <>
            <button
              type="button"
              onClick={() => setPendingHardDelete(null)}
              className="rounded-xl border border-white/10 bg-surface-elevated px-3.5 py-1.5 text-xs font-medium text-slate-200"
            >
              Отмена
            </button>
            <button
              type="button"
              data-testid="mail-hard-delete-confirm-btn"
              onClick={() => {
                const pending = pendingHardDelete;
                setPendingHardDelete(null);
                if (!pending) return;
                if (pending.kind === "messages") void onDeleteMessages(pending.targets);
                else void onBulkAction(pending.ids, "delete", undefined, pending.threadKeys);
              }}
              className="rounded-xl bg-rose-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
            >
              Удалить навсегда
            </button>
          </>
        }
      >
        <p className="text-xs leading-relaxed text-slate-300">
          {pendingHardDelete &&
          (pendingHardDelete.kind === "messages"
            ? pendingHardDelete.targets.length > 1
            : pendingHardDelete.ids.length > 1)
            ? `Вы действительно хотите безвозвратно удалить ${
                pendingHardDelete.kind === "messages"
                  ? pendingHardDelete.targets.length
                  : pendingHardDelete.ids.length
              } писем из корзины?`
            : "Вы действительно хотите безвозвратно удалить это письмо из корзины?"}
        </p>
      </Modal>

      <MailShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      {mailSettingsOpen && (
        <Suspense fallback={null}>
          <MailSettingsModal
            open
            settings={mailSettings}
            saving={mailSettingsSaving}
            onClose={onCloseMailSettings}
            onOpenExchangeSettings={onOpenExchangeSettings}
            onSave={onSaveMailSettings}
            onLoadOof={onLoadOof}
            onSaveOof={onSaveOof}
          />
        </Suspense>
      )}
    </div>
  );
}
