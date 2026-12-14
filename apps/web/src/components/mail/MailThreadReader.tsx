import type {
  ExchangeAccountDTO,
  ExchangeMailAttachmentDTO,
  ExchangeMailFolder,
  ExchangeMailFolderDTO,
  ExchangeMailInviteInfoDTO,
  ExchangeMailMessageDTO,
  ExchangeMailSettingsDTO,
  SendExchangeMailAttachmentInput,
} from "@lsm/shared/client";
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Flag,
  Forward,
  Paperclip,
  Reply,
  ReplyAll,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { getAvatarGradient, getInitials } from "../../lib/uiHelpers";
import { EmailHtmlRenderer } from "./EmailHtmlRenderer";
import { MailInlineQuickReply, type QuickReplyTransferDraft } from "./MailInlineQuickReply";
import { MailHeadersModal, MailMessageCardMenu } from "./MailMessageCardMenu";
import { MailThreadHeader } from "./MailThreadHeader";
import { printMailThread } from "./mailPrint";
import { formatMailCardDate } from "./mailThreading";
import { RecipientsViewer } from "./RecipientsViewer";

export interface MailThreadReaderProps {
  account: ExchangeAccountDTO;
  currentFolder: ExchangeMailFolder;
  selectedMessage: ExchangeMailMessageDTO;
  threadMessages: ExchangeMailMessageDTO[];
  threadLoading?: boolean;
  folders: ExchangeMailFolderDTO[];
  mailSettings: ExchangeMailSettingsDTO;
  sending: boolean;
  getAttachmentUrl: (messageId: string, attachmentId: string, download?: boolean) => string;
  onMobileBack?: () => void;
  onReply: (
    msg: ExchangeMailMessageDTO,
    mode: "reply" | "reply_all" | "forward",
    carryOver?: QuickReplyTransferDraft,
  ) => void;
  onQuickReply: (opts: {
    targetMessage: ExchangeMailMessageDTO;
    mode: "reply" | "reply_all";
    bodyText: string;
    attachments: SendExchangeMailAttachmentInput[];
  }) => Promise<void>;
  onOpenDraftInCompose?: (msg: ExchangeMailMessageDTO) => void;
  onComposeToEmail: (email: string) => void;
  onToggleRead: (msg: ExchangeMailMessageDTO) => void;
  onMarkThreadRead: (msg: ExchangeMailMessageDTO, isRead: boolean) => void;
  onToggleFlag: (msg: ExchangeMailMessageDTO) => void;
  onToggleThreadFlag: (messages: ExchangeMailMessageDTO[], nextFlagged: boolean) => void;
  onMoveMessages: (
    messages: ExchangeMailMessageDTO[],
    targetFolder: ExchangeMailFolder,
  ) => Promise<void>;
  onDeleteMessages: (messages: ExchangeMailMessageDTO[]) => Promise<void>;
  onScheduleMeetingFromMail: (msg: ExchangeMailMessageDTO) => void;
  onLoadInviteInfo?: (
    messageId: string,
    attachmentId: string,
  ) => Promise<ExchangeMailInviteInfoDTO | null>;
  onRsvpInvite?: (messageId: string, response: "accept" | "tentative" | "decline") => Promise<void>;
  onLoadHeaders?: (messageId: string) => Promise<Array<{ name: string; value: string }>>;
  onDownloadEml?: (msg: ExchangeMailMessageDTO) => Promise<void>;
  onSetCategories?: (msg: ExchangeMailMessageDTO, categories: string[]) => Promise<void>;
  onTrustImageSender?: (email: string) => void;
  onDownloadAttachment?: (messageId: string, att: ExchangeMailAttachmentDTO) => Promise<void>;
  onFetchAttachmentBlobUrl?: (
    messageId: string,
    att: ExchangeMailAttachmentDTO,
  ) => Promise<string | null>;
}

export function MailThreadReader({
  account,
  currentFolder,
  selectedMessage,
  threadMessages,
  threadLoading = false,
  folders,
  mailSettings,
  sending,
  getAttachmentUrl,
  onMobileBack,
  onReply,
  onQuickReply,
  onOpenDraftInCompose,
  onComposeToEmail,
  onToggleRead,
  onMarkThreadRead,
  onToggleFlag,
  onToggleThreadFlag,
  onMoveMessages,
  onDeleteMessages,
  onScheduleMeetingFromMail,
  onLoadInviteInfo,
  onRsvpInvite,
  onLoadHeaders,
  onDownloadEml,
  onSetCategories,
  onTrustImageSender,
  onDownloadAttachment,
  onFetchAttachmentBlobUrl,
}: MailThreadReaderProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [historyRevealed, setHistoryRevealed] = useState(false);
  const [openCardMenuId, setOpenCardMenuId] = useState<string | null>(null);
  const [cardThemeOverrides, setCardThemeOverrides] = useState<Record<string, "light" | "dark">>(
    {},
  );
  const [cardModeOverrides, setCardModeOverrides] = useState<Record<string, "html" | "text">>({});
  const [headersModalMsg, setHeadersModalMsg] = useState<ExchangeMailMessageDTO | null>(null);
  const [appTheme, setAppTheme] = useState<"light" | "dark">(() =>
    typeof document !== "undefined" &&
    document.documentElement.getAttribute("data-theme") === "light"
      ? "light"
      : "dark",
  );
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const read = () =>
      setAppTheme(
        document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark",
      );
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);

  const displayedMessages = useMemo(
    () =>
      mailSettings.groupByConversation && threadMessages.length > 0
        ? threadMessages
        : [selectedMessage],
    [selectedMessage, threadMessages, mailSettings.groupByConversation],
  );

  // Protect Sent copies when archiving/moving/deleting a thread from Inbox or other folders
  const actionableThreadMessages = useMemo(() => {
    if (currentFolder === "sentitems" || currentFolder === "all") return displayedMessages;
    const nonSent = displayedMessages.filter((m) => m.folder !== "sentitems");
    return nonSent.length > 0 ? nonSent : displayedMessages;
  }, [displayedMessages, currentFolder]);

  const latestInThread = displayedMessages[displayedMessages.length - 1] ?? selectedMessage;
  const threadIdentity = `${selectedMessage.threadKey}:${selectedMessage.id}`;
  const prevThreadRef = useRef("");
  const hydratedThreadLenRef = useRef(0);

  useEffect(() => {
    const latest = displayedMessages[displayedMessages.length - 1] ?? selectedMessage;
    const isNonLatestTarget = displayedMessages.length > 1 && selectedMessage.id !== latest.id;

    if (prevThreadRef.current !== threadIdentity) {
      prevThreadRef.current = threadIdentity;
      hydratedThreadLenRef.current = displayedMessages.length;
      setExpandedIds(
        isNonLatestTarget ? new Set([selectedMessage.id, latest.id]) : new Set([latest.id]),
      );
      setHistoryRevealed(isNonLatestTarget);
      setOpenCardMenuId(null);
      setCardThemeOverrides({});
      setCardModeOverrides({});
    } else if (displayedMessages.length !== hydratedThreadLenRef.current) {
      // Thread just hydrated from [selectedMessage] to full threadMessages
      hydratedThreadLenRef.current = displayedMessages.length;
      setExpandedIds((prev) => {
        const next = new Set(prev);
        next.add(latest.id);
        if (isNonLatestTarget) next.add(selectedMessage.id);
        return next;
      });
      if (isNonLatestTarget) {
        setHistoryRevealed(true);
        window.requestAnimationFrame(() => {
          const targetEl = scrollContainerRef.current?.querySelector(
            `[data-testid="mail-thread-message-${selectedMessage.id}"]`,
          );
          targetEl?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        });
      }
    }
  }, [threadIdentity, displayedMessages, selectedMessage]);

  useEffect(() => {
    if (!openCardMenuId) return;
    const close = () => setOpenCardMenuId(null);
    window.addEventListener("click", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", close);
    };
  }, [openCardMenuId]);

  const myEmailLower = account.email.toLowerCase();
  const folderNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of folders) map.set(f.id, f.name);
    return map;
  }, [folders]);

  const threadHasUnread = displayedMessages.some((m) => !m.isRead);
  const threadFlagged = displayedMessages.some((m) => m.isFlagged);
  const allExpanded =
    displayedMessages.length > 1 &&
    historyRevealed &&
    displayedMessages.every((m) => expandedIds.has(m.id));

  const toggleExpandAll = () => {
    if (allExpanded) {
      setHistoryRevealed(false);
      setExpandedIds(new Set([latestInThread.id]));
    } else {
      setHistoryRevealed(true);
      setExpandedIds(new Set(displayedMessages.map((m) => m.id)));
    }
  };

  const toggleExpandMessage = (msg: ExchangeMailMessageDTO) => {
    const willOpen = !expandedIds.has(msg.id);
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(msg.id)) next.delete(msg.id);
      else next.add(msg.id);
      return next;
    });
    if (willOpen && !msg.isRead && mailSettings.markReadOnOpen) onToggleRead(msg);
  };

  const shouldCollapseHistory = !historyRevealed && displayedMessages.length > 2;
  const hiddenHistoryMessages = shouldCollapseHistory ? displayedMessages.slice(0, -1) : [];
  const visibleMessages = shouldCollapseHistory ? displayedMessages.slice(-1) : displayedMessages;

  const historySummaryNames = useMemo(() => {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const m of hiddenHistoryMessages) {
      const n = m.fromName || m.fromEmail || "Участник";
      if (!seen.has(n.toLowerCase())) {
        seen.add(n.toLowerCase());
        names.push(n);
      }
    }
    return names.slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3}` : "");
  }, [hiddenHistoryMessages]);

  return (
    <div data-testid="mail-reader" className="flex flex-1 min-h-0 flex-col bg-canvas">
      <MailThreadHeader
        latestInThread={latestInThread}
        displayedCount={displayedMessages.length}
        threadLoading={threadLoading}
        threadHasUnread={threadHasUnread}
        threadFlagged={threadFlagged}
        allExpanded={allExpanded}
        folders={folders}
        mailSettings={mailSettings}
        onMobileBack={onMobileBack}
        onToggleExpandAll={toggleExpandAll}
        onToggleThreadFlag={() => onToggleThreadFlag(displayedMessages, !threadFlagged)}
        onMarkThreadRead={() => onMarkThreadRead(latestInThread, threadHasUnread)}
        onReply={(mode) => onReply(latestInThread, mode)}
        onScheduleMeeting={() => onScheduleMeetingFromMail(latestInThread)}
        onMoveThread={(targetFolder) => void onMoveMessages(actionableThreadMessages, targetFolder)}
        onDeleteThread={() => void onDeleteMessages(actionableThreadMessages)}
        onPrintThread={() =>
          void printMailThread(
            latestInThread.subject,
            displayedMessages,
            mailSettings.autoLoadExternalImages,
            onFetchAttachmentBlobUrl,
          )
        }
        onSetCategories={
          onSetCategories ? (cats) => void onSetCategories(latestInThread, cats) : undefined
        }
        onOpenDraftInCompose={
          onOpenDraftInCompose ? () => onOpenDraftInCompose(latestInThread) : undefined
        }
      />

      <div
        ref={scrollContainerRef}
        data-testid="mail-reader-scroll"
        className="lsm-scroll flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 pt-3 sm:pt-4 pb-6"
      >
        <div className="mx-auto max-w-3xl space-y-3">
          {hiddenHistoryMessages.length > 0 && (
            <div
              data-testid="mail-thread-collapsed-banner"
              className="flex items-center justify-between gap-2 rounded-2xl border border-white/[0.08] bg-surface/85 px-3 py-2 sm:px-3.5 sm:py-2.5"
            >
              <button
                type="button"
                onClick={() => setHistoryRevealed(true)}
                className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
              >
                <span className="flex h-6 w-6 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-full border border-sky-500/30 bg-sky-500/15 text-xs font-semibold text-sky-300 tabular-nums">
                  {hiddenHistoryMessages.length}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-200">
                    Предыдущие сообщения ({hiddenHistoryMessages.length})
                  </div>
                  <div className="truncate text-[11px] text-slate-400">{historySummaryNames}</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setHistoryRevealed(true)}
                className="shrink-0 rounded-lg border border-white/10 bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-surface-hover transition"
              >
                Показать
              </button>
            </div>
          )}

          <div className="relative space-y-3">
            {visibleMessages.length > 1 && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-[28px] sm:left-[34px] top-8 bottom-8 w-px bg-white/[0.09]"
              />
            )}

            {visibleMessages.map((msg) => {
              const isExp = expandedIds.has(msg.id);
              const isMine =
                msg.folder === "sentitems" ||
                (Boolean(msg.fromEmail) && msg.fromEmail!.toLowerCase() === myEmailLower);
              const senderDisplay = msg.fromName || msg.fromEmail || "Неизвестный отправитель";
              const isMulti = displayedMessages.length > 1;
              const hasHtml = Boolean(msg.bodyHtml?.trim());
              const curCardTheme = cardThemeOverrides[msg.id] ?? null;
              const resolvedDefaultTheme: "light" | "dark" =
                mailSettings.readerTheme === "auto" ? appTheme : mailSettings.readerTheme;
              const effectiveCardTheme: "light" | "dark" = curCardTheme ?? resolvedDefaultTheme;
              const curCardMode = cardModeOverrides[msg.id] ?? null;

              return (
                <div
                  key={msg.id}
                  data-testid={`mail-thread-message-${msg.id}`}
                  className={`relative rounded-2xl border transition ${
                    isExp
                      ? "border-white/[0.09] bg-surface shadow-sm"
                      : "border-white/[0.06] bg-surface/65 hover:bg-surface-elevated/85"
                  }`}
                >
                  <div className="flex items-start gap-2 px-3 sm:px-4 py-2.5 sm:py-3">
                    <button
                      type="button"
                      aria-expanded={isExp}
                      onClick={() => {
                        if (isMulti) toggleExpandMessage(msg);
                      }}
                      className={`flex min-w-0 flex-1 items-start gap-2.5 sm:gap-3 text-left ${isMulti ? "cursor-pointer" : "cursor-default"}`}
                    >
                      <div
                        className={`relative z-10 flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-xs font-semibold text-white ring-2 ring-surface ${getAvatarGradient(senderDisplay)}`}
                      >
                        {getInitials(senderDisplay)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-0.5 sm:gap-2">
                          <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                            <span className="text-[13px] font-semibold text-white break-words">
                              {senderDisplay}
                            </span>
                            {isExp &&
                              msg.fromEmail &&
                              msg.fromName &&
                              msg.fromName !== msg.fromEmail && (
                                <span className="hidden sm:inline truncate text-[11px] text-slate-400">
                                  &lt;{msg.fromEmail}&gt;
                                </span>
                              )}
                            {isMine && (
                              <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium leading-none text-emerald-300">
                                Вы
                              </span>
                            )}
                            {msg.importance === "high" && (
                              <span className="inline-flex items-center gap-0.5 rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium leading-none text-rose-300">
                                <AlertCircle className="h-2.5 w-2.5" />
                                Важно
                              </span>
                            )}
                            {!msg.isRead && (
                              <span className="rounded-md bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-medium leading-none text-sky-300">
                                Новое
                              </span>
                            )}
                          </div>
                          <span className="shrink-0 sm:pt-0.5 text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
                            {formatMailCardDate(msg.receivedAt)}
                          </span>
                        </div>
                        {!isExp && (
                          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-400">
                            {msg.hasAttachments && (
                              <Paperclip className="h-3 w-3 shrink-0 text-sky-400" />
                            )}
                            <span className="truncate">
                              {msg.bodyPreview || msg.bodyText || "(Пустое сообщение)"}
                            </span>
                          </div>
                        )}
                      </div>
                    </button>

                    {/* Unified minimal per-card controls */}
                    <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
                      {isMulti && (visibleMessages.length > 1 || msg.id !== latestInThread.id) && (
                        <button
                          type="button"
                          data-testid={`mail-card-flag-${msg.id}`}
                          onClick={() => onToggleFlag(msg)}
                          title={
                            msg.isFlagged ? "Снять флажок с письма" : "Поставить флажок на письмо"
                          }
                          className={`inline-flex rounded-lg p-1.5 transition ${
                            msg.isFlagged
                              ? "text-amber-400 hover:bg-amber-500/15"
                              : "text-slate-400 hover:bg-white/10 hover:text-amber-300"
                          }`}
                        >
                          <Flag
                            className={`h-3.5 w-3.5 ${msg.isFlagged ? "fill-amber-400" : ""}`}
                          />
                        </button>
                      )}
                      {isExp && (
                        <MailMessageCardMenu
                          msg={msg}
                          isMulti={isMulti}
                          hasHtml={hasHtml}
                          isOpen={openCardMenuId === msg.id}
                          effectiveCardTheme={effectiveCardTheme}
                          curCardMode={curCardMode}
                          onToggleOpen={() =>
                            setOpenCardMenuId((cur) => (cur === msg.id ? null : msg.id))
                          }
                          onClose={() => setOpenCardMenuId(null)}
                          onReply={(mode) => onReply(msg, mode)}
                          onToggleTheme={() =>
                            setCardThemeOverrides((prev) => ({
                              ...prev,
                              [msg.id]: effectiveCardTheme === "light" ? "dark" : "light",
                            }))
                          }
                          onToggleMode={() =>
                            setCardModeOverrides((prev) => ({
                              ...prev,
                              [msg.id]: prev[msg.id] === "text" ? "html" : "text",
                            }))
                          }
                          onOpenHeaders={() => setHeadersModalMsg(msg)}
                          onDownloadEml={onDownloadEml ? () => void onDownloadEml(msg) : undefined}
                          onToggleRead={() => onToggleRead(msg)}
                          onDelete={() => void onDeleteMessages([msg])}
                        />
                      )}
                      {isMulti && (
                        <button
                          type="button"
                          onClick={() => toggleExpandMessage(msg)}
                          aria-label={isExp ? "Свернуть письмо" : "Развернуть письмо"}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white transition"
                        >
                          {isExp ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {isExp && (
                    <div className="px-3 sm:px-4 pb-3.5 sm:pb-4 space-y-2.5 sm:space-y-3">
                      <div className="pl-0 sm:pl-12 -mt-2">
                        <RecipientsViewer
                          fromName={msg.fromName}
                          fromEmail={msg.fromEmail}
                          toRecipients={msg.toRecipients}
                          ccRecipients={msg.ccRecipients}
                          bccRecipients={msg.bccRecipients}
                          receivedAt={msg.receivedAt}
                          folderLabel={folderNameById.get(msg.folder) || msg.folder}
                          onComposeTo={onComposeToEmail}
                        />
                      </div>
                      <EmailHtmlRenderer
                        messageId={msg.id}
                        subject={msg.subject}
                        organizer={msg.fromName || msg.fromEmail}
                        fromEmail={msg.fromEmail}
                        trustedSender={Boolean(
                          msg.fromEmail &&
                            mailSettings.trustedImageSenders?.some(
                              (e) => e.toLowerCase() === msg.fromEmail!.toLowerCase(),
                            ),
                        )}
                        bodyHtml={msg.bodyHtml}
                        bodyText={msg.bodyText}
                        bodyPreview={msg.bodyPreview}
                        attachments={msg.attachments}
                        hasAttachments={msg.hasAttachments}
                        meetingInvite={msg.meetingInvite}
                        defaultTheme={mailSettings.readerTheme}
                        themeOverride={curCardTheme}
                        viewModeOverride={curCardMode}
                        autoLoadExternalImages={mailSettings.autoLoadExternalImages}
                        collapseQuotedText={mailSettings.collapseQuotedText}
                        getAttachmentUrl={getAttachmentUrl}
                        onDownloadAttachment={onDownloadAttachment}
                        onFetchAttachmentBlobUrl={onFetchAttachmentBlobUrl}
                        onTrustImageSender={onTrustImageSender}
                        onComposeToEmail={onComposeToEmail}
                        onAddInviteToCalendar={() => onScheduleMeetingFromMail(msg)}
                        onLoadInviteInfo={onLoadInviteInfo}
                        onRsvpInvite={onRsvpInvite}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="hidden md:block">
            <MailInlineQuickReply
              myEmail={account.email}
              targetMessage={latestInThread}
              defaultReplyAction={mailSettings.defaultReplyAction}
              sending={sending}
              onQuickReply={onQuickReply}
              onOpenFullCompose={onReply}
            />
          </div>
        </div>
      </div>

      {headersModalMsg && (
        <MailHeadersModal
          msg={headersModalMsg}
          onLoadHeaders={onLoadHeaders}
          onClose={() => setHeadersModalMsg(null)}
        />
      )}

      {/* Compact mobile sticky reply bar (keeps top header ultra-slim on 390px screens!) */}
      <div className="md:hidden shrink-0 flex items-center gap-1.5 border-t border-white/[0.07] bg-surface px-3 py-2">
        <button
          type="button"
          onClick={() => onReply(latestInThread, "reply")}
          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-accent py-2 text-xs font-semibold text-white hover:bg-accent-hover transition"
        >
          <Reply className="h-3.5 w-3.5" />
          <span>Ответить</span>
        </button>
        <button
          type="button"
          onClick={() => onReply(latestInThread, "reply_all")}
          className="inline-flex items-center justify-center gap-1 rounded-xl border border-white/10 bg-surface-elevated px-3 py-2 text-xs font-medium text-slate-200"
        >
          <ReplyAll className="h-3.5 w-3.5" />
          <span>Всем</span>
        </button>
        <button
          type="button"
          onClick={() => onReply(latestInThread, "forward")}
          aria-label="Переслать"
          className="inline-flex items-center justify-center rounded-xl border border-white/10 bg-surface-elevated px-3 py-2 text-xs font-medium text-slate-200"
        >
          <Forward className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
