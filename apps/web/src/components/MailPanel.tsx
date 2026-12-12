import {
  DEFAULT_EXCHANGE_MAIL_SETTINGS,
  type ExchangeAccountDTO,
  type ExchangeEmailAddressDTO,
  type ExchangeMailFolder,
  type ExchangeMailFolderDTO,
  type ExchangeMailImportance,
  type ExchangeMailMessageDTO,
  type ExchangeMailSettingsDTO,
  type PublicUser,
  type SendExchangeMailInput,
} from "@lsm/shared/client";
import {
  AlertCircle,
  Archive,
  Bold,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  FileEdit,
  Folder,
  FolderInput,
  FolderPlus,
  Forward,
  Inbox,
  Italic,
  Layers,
  List,
  Loader2,
  Mail,
  MailOpen,
  Paperclip,
  Pencil,
  PenSquare,
  Quote,
  RefreshCw,
  Reply,
  ReplyAll,
  Save,
  Search,
  Send,
  Server,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Underline,
  X,
} from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { getAvatarGradient, getInitials } from "../lib/uiHelpers";
import { getOpenModalCount } from "../lib/useModalA11y";
import { EmptyState } from "./EmptyState";
import { EmailHtmlRenderer, sanitizeEmailHtml } from "./mail/EmailHtmlRenderer";
import { groupMailMessagesIntoThreads } from "./mail/mailThreading";
import { ContactPickerModal, RecipientPickerInput } from "./mail/RecipientPickerInput";
import { RecipientsViewer } from "./mail/RecipientsViewer";
import { MailListSkeleton } from "./Skeletons";

const MailSettingsModal = lazy(() =>
  import("./mail/MailSettingsModal").then((m) => ({ default: m.MailSettingsModal })),
);

export interface MailComposeInitial {
  mode?: "new" | "reply" | "reply_all" | "forward";
  to?: string[];
  cc?: string[];
  bcc?: string[];
  subject?: string;
  body?: string;
  quotedHtml?: string | null;
  quotedText?: string | null;
  replyToMessageId?: string;
}

const FOLDER_ICONS = {
  inbox: Inbox,
  sentitems: Send,
  drafts: FileEdit,
  archive: Archive,
  junkemail: ShieldAlert,
  deleteditems: Trash2,
} as const;
const renderFolderIcon = (f: ExchangeMailFolderDTO) => {
  const Icon = FOLDER_ICONS[f.systemType as keyof typeof FOLDER_ICONS] ?? Folder;
  return <Icon className="h-3.5 w-3.5 shrink-0" />;
};

export interface MailSidebarProps {
  account: ExchangeAccountDTO | null;
  folder: ExchangeMailFolder;
  folders: ExchangeMailFolderDTO[];
  onFolderChange: (folder: ExchangeMailFolder) => void;
  onCreateFolder: (name: string) => Promise<void>;
  onRenameFolder: (folderKey: string, name: string) => Promise<void>;
  onDeleteFolder: (folderKey: string) => Promise<void>;
  unreadInboxCount: number;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  messages: ExchangeMailMessageDTO[];
  selectedMessageId: string | null;
  selectedThreadKey: string | null;
  loading: boolean;
  syncing: boolean;
  mailSettings: ExchangeMailSettingsDTO;
  onToggleGroupByConversation: () => void;
  onSelectMessage: (msg: ExchangeMailMessageDTO) => void;
  onSyncMail: () => void;
  onOpenCompose: () => void;
  onOpenExchangeSettings: () => void;
  onOpenMailSettings: () => void;
}

export function MailSidebar({
  account,
  folder,
  folders,
  onFolderChange,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  unreadInboxCount,
  searchQuery,
  onSearchChange,
  messages,
  selectedMessageId,
  selectedThreadKey,
  loading,
  syncing,
  mailSettings,
  onToggleGroupByConversation,
  onSelectMessage,
  onSyncMail,
  onOpenCompose,
  onOpenExchangeSettings,
  onOpenMailSettings,
}: MailSidebarProps) {
  const [foldersExpanded, setFoldersExpanded] = useState(true);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState("");
  const [folderBusy, setFolderBusy] = useState(false);

  const effectiveFolders = useMemo<ExchangeMailFolderDTO[]>(
    () =>
      folders.length > 0
        ? folders
        : [
            {
              id: "inbox",
              ewsFolderId: null,
              name: "Входящие",
              kind: "system",
              systemType: "inbox",
              unreadCount: unreadInboxCount,
              totalCount: 0,
            },
            {
              id: "sentitems",
              ewsFolderId: null,
              name: "Отправленные",
              kind: "system",
              systemType: "sentitems",
              unreadCount: 0,
              totalCount: 0,
            },
          ],
    [folders, unreadInboxCount],
  );
  const threadGroups = useMemo(() => groupMailMessagesIntoThreads(messages), [messages]);

  if (!account || account.status === "disconnected") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-5 text-center space-y-3">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-cyan-500/30 bg-cyan-500/15 text-cyan-400">
          <Mail className="h-6 w-6" />
        </div>
        <div className="space-y-1">
          <div className="text-sm font-semibold text-white">Почта Exchange не подключена</div>
          <p className="text-xs text-slate-400">
            Подключите свой корпоративный аккаунт Exchange (EWS), чтобы читать и отправлять письма
            прямо в LSM.Comms.
          </p>
        </div>
        <button
          type="button"
          data-testid="mail-connect-exchange-btn"
          onClick={onOpenExchangeSettings}
          className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover transition"
        >
          <Server className="h-3.5 w-3.5" />
          Подключить Exchange
        </button>
      </div>
    );
  }

  const submitRename = (id: string) => {
    const n = renameVal.trim();
    if (!n || folderBusy) return;
    setFolderBusy(true);
    void onRenameFolder(id, n)
      .then(() => {
        setRenamingKey(null);
        setRenameVal("");
      })
      .finally(() => setFolderBusy(false));
  };
  const listItems = mailSettings.groupByConversation
    ? threadGroups.map((g) => ({
        key: g.threadKey,
        msg: g.latest,
        threadKey: g.threadKey,
        count: g.messages.length,
        hasUnread: g.unreadCount > 0,
        hasAtt: g.hasAttachments,
        selected:
          selectedThreadKey === g.threadKey || g.messages.some((m) => m.id === selectedMessageId),
        counterpart:
          folder === "sentitems"
            ? g.latest.toRecipients.map((r) => r.name || r.email).join(", ") || "Получатель"
            : g.participants.slice(0, 2).join(", "),
      }))
    : messages.map((m) => ({
        key: m.id,
        msg: m,
        threadKey: undefined,
        count: 1,
        hasUnread: !m.isRead,
        hasAtt: m.hasAttachments,
        selected: selectedMessageId === m.id,
        counterpart:
          folder === "sentitems"
            ? m.toRecipients.map((r) => r.name || r.email).join(", ") || "Получатель"
            : m.fromName || m.fromEmail || "Отправитель",
      }));

  return (
    <div className="flex flex-1 min-h-0 flex-col">
      <div className="shrink-0 border-b border-white/[0.06] p-3 space-y-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="mail-compose-btn"
            onClick={onOpenCompose}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-accent px-3 py-2 text-xs font-semibold text-white hover:bg-accent-hover transition"
          >
            <PenSquare className="h-3.5 w-3.5" />
            Написать
          </button>
          <button
            type="button"
            data-testid="mail-sync-btn"
            disabled={syncing}
            onClick={onSyncMail}
            title="Синхронизировать почту Exchange"
            className="rounded-xl border border-white/10 bg-surface-elevated p-2 text-slate-200 disabled:opacity-50 transition"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin text-sky-400" : ""}`} />
          </button>
          <button
            type="button"
            data-testid="mail-settings-btn"
            onClick={onOpenMailSettings}
            title="Настройки почты и ответов"
            className="rounded-xl border border-white/10 bg-surface-elevated p-2 text-slate-300 hover:text-sky-300 transition"
          >
            <SlidersHorizontal className="h-4 w-4" />
          </button>
          <button
            type="button"
            data-testid="mail-ews-settings-btn"
            onClick={onOpenExchangeSettings}
            title="Подключение Exchange (EWS)"
            className="rounded-xl border border-white/10 bg-surface-elevated p-2 text-slate-300 transition"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>

        <div className="rounded-xl border border-white/[0.06] bg-canvas/90 p-1.5">
          <div className="flex items-center justify-between px-1.5 pb-1">
            <button
              type="button"
              onClick={() => setFoldersExpanded((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400 hover:text-slate-200 transition"
            >
              {foldersExpanded ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
              <span>Папки ({effectiveFolders.length})</span>
            </button>
            <button
              type="button"
              data-testid="mail-create-folder-btn"
              onClick={() => {
                setFoldersExpanded(true);
                setCreatingFolder((v) => !v);
              }}
              title="Создать папку"
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-sky-400 hover:bg-sky-500/15 transition"
            >
              <FolderPlus className="h-3 w-3" />
              <span>Новая</span>
            </button>
          </div>
          {foldersExpanded && (
            <div className="lsm-scroll max-h-44 overflow-y-auto space-y-0.5">
              {creatingFolder && (
                <form
                  data-testid="mail-create-folder-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const n = newFolderName.trim();
                    if (!n || folderBusy) return;
                    setFolderBusy(true);
                    void onCreateFolder(n)
                      .then(() => {
                        setNewFolderName("");
                        setCreatingFolder(false);
                      })
                      .finally(() => setFolderBusy(false));
                  }}
                  className="flex items-center gap-1 px-1 py-1"
                >
                  <input
                    type="text"
                    autoFocus
                    data-testid="mail-new-folder-input"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="Название папки..."
                    className="min-w-0 flex-1 rounded-lg border border-sky-500/50 bg-surface px-2 py-1 text-xs text-white placeholder-slate-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    data-testid="mail-new-folder-submit"
                    disabled={folderBusy || !newFolderName.trim()}
                    className="rounded-lg bg-accent p-1 text-white hover:bg-accent-hover disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingFolder(false);
                      setNewFolderName("");
                    }}
                    className="rounded-lg p-1 text-slate-400 hover:bg-white/10"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </form>
              )}
              {effectiveFolders.map((f) =>
                renamingKey === f.id ? (
                  <div key={f.id} className="flex items-center gap-1 px-1 py-0.5">
                    <input
                      type="text"
                      autoFocus
                      value={renameVal}
                      onChange={(e) => setRenameVal(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          submitRename(f.id);
                        } else if (e.key === "Escape") setRenamingKey(null);
                      }}
                      className="min-w-0 flex-1 rounded-lg border border-sky-500/50 bg-surface px-2 py-1 text-xs text-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => submitRename(f.id)}
                      className="rounded bg-accent p-1 text-white"
                    >
                      <Check className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenamingKey(null)}
                      className="rounded p-1 text-slate-400 hover:bg-white/10"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ) : (
                  <div
                    key={f.id}
                    className={`group flex items-center justify-between rounded-lg transition ${folder === f.id ? "bg-selection text-white" : "text-slate-300 hover:bg-white/[0.05] hover:text-white"}`}
                  >
                    <button
                      type="button"
                      data-testid={`mail-folder-${f.id}`}
                      onClick={() => onFolderChange(f.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-xs font-medium"
                    >
                      {renderFolderIcon(f)}
                      <span className="truncate">{f.name}</span>
                    </button>
                    <div className="flex shrink-0 items-center gap-1 pr-1.5">
                      {f.kind === "custom" && (
                        <div className="hidden group-hover:flex items-center gap-0.5">
                          <button
                            type="button"
                            title="Переименовать папку"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRenamingKey(f.id);
                              setRenameVal(f.name);
                            }}
                            className="rounded p-0.5 text-slate-300 hover:bg-white/15"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Удалить папку"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onDeleteFolder(f.id);
                            }}
                            className="rounded p-0.5 text-rose-300 hover:bg-rose-500/20"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                      {f.unreadCount > 0 ? (
                        <span className="rounded-full bg-sky-500 px-1.5 py-0.2 text-[10px] font-semibold text-white">
                          {f.unreadCount}
                        </span>
                      ) : f.totalCount > 0 ? (
                        <span className="text-[10px] text-slate-400 tabular-nums">
                          {f.totalCount}
                        </span>
                      ) : null}
                    </div>
                  </div>
                ),
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Поиск по письмам..."
              className="w-full rounded-full bg-surface-elevated py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder-slate-400 outline-none focus:ring-1 focus:ring-sky-500/50"
            />
          </div>
          <button
            type="button"
            data-testid="mail-group-toggle-btn"
            onClick={onToggleGroupByConversation}
            title={
              mailSettings.groupByConversation
                ? "Группировка по перепискам включена (нажмите для плоского списка)"
                : "Плоский список (нажмите для группировки по перепискам)"
            }
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1.5 text-[11px] font-medium transition ${mailSettings.groupByConversation ? "border-sky-500/40 bg-sky-500/15 text-sky-300" : "border-white/10 bg-surface-elevated text-slate-400 hover:text-slate-200"}`}
          >
            <Layers className="h-3 w-3" />
            <span>Цепочки</span>
          </button>
        </div>
      </div>

      <div
        data-testid="mail-sidebar-list"
        className="lsm-scroll flex-1 min-h-0 overflow-y-auto p-1.5 space-y-1"
      >
        {loading && messages.length === 0 ? (
          <MailListSkeleton />
        ) : messages.length === 0 ? (
          <EmptyState
            compact
            tone={searchQuery ? "slate" : "sky"}
            icon={searchQuery ? <Search className="h-5 w-5" /> : <MailOpen className="h-5 w-5" />}
            title={searchQuery ? "Письма не найдены" : "Папка пуста"}
            description={
              searchQuery
                ? "Письма по запросу не найдены. Попробуйте изменить фильтры."
                : "В этой папке пока нет писем."
            }
            primaryAction={
              !searchQuery
                ? {
                    label: "Написать письмо",
                    icon: <PenSquare className="h-3.5 w-3.5" />,
                    onClick: onOpenCompose,
                  }
                : undefined
            }
          />
        ) : (
          listItems.map((it) => (
            <button
              key={it.key}
              type="button"
              data-testid={`mail-item-${it.msg.id}`}
              data-thread-key={it.threadKey}
              onClick={() => onSelectMessage(it.msg)}
              className={`w-full rounded-xl border p-2.5 text-left transition ${it.selected ? "border-sky-400/50 bg-selection/90 text-white" : "border-white/[0.04] bg-surface-elevated/65 text-slate-200 hover:bg-surface-elevated"}`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  {it.hasUnread && <span className="h-2 w-2 shrink-0 rounded-full bg-sky-400" />}
                  <span
                    className={`truncate text-xs ${it.hasUnread ? "font-semibold text-white" : "font-medium text-slate-200"}`}
                  >
                    {it.counterpart}
                  </span>
                  {it.count > 1 && (
                    <span
                      data-testid="mail-thread-count"
                      className="shrink-0 rounded-full bg-white/15 px-1.5 py-0.2 text-[10px] font-semibold text-sky-200"
                    >
                      {it.count}
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1 text-[10px] text-slate-400 tabular-nums">
                  {it.msg.importance === "high" && (
                    <AlertCircle className="h-3 w-3 text-rose-400" />
                  )}
                  {it.hasAtt && <Paperclip className="h-3 w-3 text-slate-400" />}
                  <span>
                    {new Date(it.msg.receivedAt).toLocaleDateString("ru-RU", {
                      day: "2-digit",
                      month: "2-digit",
                    })}
                  </span>
                </div>
              </div>
              <div
                className={`mt-0.5 truncate text-xs ${it.hasUnread ? "font-semibold text-sky-100" : "text-slate-300"}`}
              >
                {it.msg.subject}
              </div>
              {it.msg.bodyPreview && (
                <div className="mt-0.5 line-clamp-1 text-[11px] text-slate-400">
                  {it.msg.bodyPreview}
                </div>
              )}
            </button>
          ))
        )}
      </div>
    </div>
  );
}

export interface MailPanelProps {
  account: ExchangeAccountDTO | null;
  selectedMessage: ExchangeMailMessageDTO | null;
  threadMessages: ExchangeMailMessageDTO[];
  threadLoading?: boolean;
  folders: ExchangeMailFolderDTO[];
  contacts: PublicUser[];
  recentMessages?: ExchangeMailMessageDTO[];
  mailSettings: ExchangeMailSettingsDTO;
  mailSettingsOpen: boolean;
  mailSettingsSaving?: boolean;
  onCloseMailSettings: () => void;
  onSaveMailSettings: (next: ExchangeMailSettingsDTO) => Promise<void>;
  composeOpen: boolean;
  composeInitial?: MailComposeInitial | null;
  sending: boolean;
  onCloseCompose: () => void;
  onSendMail: (payload: SendExchangeMailInput) => Promise<void>;
  onReply: (msg: ExchangeMailMessageDTO, mode: "reply" | "reply_all" | "forward") => void;
  onComposeToEmail: (email: string) => void;
  onToggleRead: (msg: ExchangeMailMessageDTO) => void;
  onMoveMessage: (msg: ExchangeMailMessageDTO, targetFolder: ExchangeMailFolder) => Promise<void>;
  onDeleteMessage: (msg: ExchangeMailMessageDTO) => Promise<void>;
  onScheduleMeetingFromMail: (msg: ExchangeMailMessageDTO) => void;
  onOpenExchangeSettings: () => void;
  onOpenCompose?: () => void;
}

const escHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function MailPanel({
  account,
  selectedMessage,
  threadMessages,
  threadLoading = false,
  folders,
  contacts,
  recentMessages = [],
  mailSettings = DEFAULT_EXCHANGE_MAIL_SETTINGS,
  mailSettingsOpen,
  mailSettingsSaving = false,
  onCloseMailSettings,
  onSaveMailSettings,
  composeOpen,
  composeInitial,
  sending,
  onCloseCompose,
  onSendMail,
  onReply,
  onComposeToEmail,
  onToggleRead,
  onMoveMessage,
  onDeleteMessage,
  onScheduleMeetingFromMail,
  onOpenExchangeSettings,
  onOpenCompose,
}: MailPanelProps) {
  const [toList, setToList] = useState<string[]>([]);
  const [ccList, setCcList] = useState<string[]>([]);
  const [bccList, setBccList] = useState<string[]>([]);
  const [showCc, setShowCc] = useState(false);
  const [showBcc, setShowBcc] = useState(false);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [composeFormat, setComposeFormat] = useState<"html" | "text">(
    mailSettings.defaultComposeFormat,
  );
  const [importance, setImportance] = useState<ExchangeMailImportance>("normal");
  const [includeQuote, setIncludeQuote] = useState(mailSettings.includeQuoteOnReply);
  const [composeError, setComposeError] = useState<string | null>(null);
  const [contactModalTarget, setContactModalTarget] = useState<"to" | "cc" | "bcc" | null>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const mailSettingsRef = useRef(mailSettings);
  mailSettingsRef.current = mailSettings;

  const displayedMessages = useMemo(
    () =>
      !selectedMessage
        ? []
        : mailSettings.groupByConversation && threadMessages.length > 0
          ? threadMessages
          : [selectedMessage],
    [selectedMessage, threadMessages, mailSettings.groupByConversation],
  );

  const latestDisplayedMessageId =
    displayedMessages.length > 0
      ? (displayedMessages[displayedMessages.length - 1]?.id ?? null)
      : null;
  const displayedCount = displayedMessages.length;
  const selectedMessageId = selectedMessage?.id ?? null;

  useEffect(() => {
    if (!selectedMessageId || displayedCount === 0 || !latestDisplayedMessageId) {
      setExpandedIds(new Set());
      return;
    }
    setExpandedIds(new Set([latestDisplayedMessageId]));
  }, [selectedMessageId, displayedCount, latestDisplayedMessageId]);

  const initSig = useMemo(
    () =>
      !composeOpen
        ? ""
        : JSON.stringify({
            mode: composeInitial?.mode ?? "new",
            to: composeInitial?.to ?? [],
            cc: composeInitial?.cc ?? [],
            bcc: composeInitial?.bcc ?? [],
            subject: composeInitial?.subject ?? "",
            replyToMessageId: composeInitial?.replyToMessageId ?? "",
            body: composeInitial?.body ?? "",
          }),
    [composeOpen, composeInitial],
  );
  useEffect(() => {
    if (!composeOpen || !initSig) return;
    const init = JSON.parse(initSig) as {
      mode: string;
      to: string[];
      cc: string[];
      bcc: string[];
      subject: string;
      replyToMessageId: string;
      body: string;
    };
    const st = mailSettingsRef.current;
    setToList(init.to);
    setCcList(init.cc);
    setBccList(init.bcc);
    setShowCc(init.cc.length > 0);
    setShowBcc(init.bcc.length > 0);
    setSubject(init.subject);
    setBody(
      init.body +
        (st.signatureEnabled && st.signatureText.trim()
          ? `\n\n--\n${st.signatureText.trim()}`
          : ""),
    );
    setComposeFormat(st.defaultComposeFormat);
    setImportance("normal");
    setIncludeQuote(init.mode === "forward" ? true : st.includeQuoteOnReply);
    setComposeError(null);
  }, [composeOpen, initSig]);

  const recentContacts = useMemo<ExchangeEmailAddressDTO[]>(() => {
    const map = new Map<string, ExchangeEmailAddressDTO>();
    for (const m of recentMessages) {
      if (m.fromEmail && !map.has(m.fromEmail.toLowerCase()))
        map.set(m.fromEmail.toLowerCase(), { name: m.fromName || m.fromEmail, email: m.fromEmail });
      for (const r of [...m.toRecipients, ...m.ccRecipients])
        if (r.email && !map.has(r.email.toLowerCase())) map.set(r.email.toLowerCase(), r);
    }
    return [...map.values()];
  }, [recentMessages]);
  const folderNameById = useMemo(() => new Map(folders.map((f) => [f.id, f.name])), [folders]);

  const applyFormatSnippet = (prefix: string, suffix: string, fallback: string) => {
    const ta = bodyTextareaRef.current;
    if (!ta) {
      setBody((p) => `${p}${prefix}${fallback}${suffix}`);
      return;
    }
    const s = ta.selectionStart ?? body.length;
    const e = ta.selectionEnd ?? body.length;
    const sel = body.slice(s, e) || fallback;
    setBody(`${body.slice(0, s)}${prefix}${sel}${suffix}${body.slice(e)}`);
    window.requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(s + prefix.length, s + prefix.length + sel.length);
    });
  };

  async function submitCompose(saveAsDraft: boolean) {
    setComposeError(null);
    if (!toList.length && !saveAsDraft) return setComposeError("Укажите хотя бы одного получателя");
    if (!subject.trim()) return setComposeError("Укажите тему письма");
    if (!body.trim() && !composeInitial?.quotedText) return setComposeError("Введите текст письма");
    const isHtml = composeFormat === "html";
    const rawBody = body.trim();
    const renderHtml = (raw: string) =>
      /<\/?(?:b|strong|i|em|u|ul|ol|li|blockquote|br|p|div|a|span)\b/i.test(raw)
        ? sanitizeEmailHtml(raw.replace(/\r?\n/g, "<br/>"), true, false).html
        : escHtml(raw).replace(/\n/g, "<br/>");
    let finalBody = rawBody;
    if (includeQuote && (composeInitial?.quotedHtml || composeInitial?.quotedText)) {
      if (isHtml) {
        const qb = composeInitial.quotedHtml
          ? sanitizeEmailHtml(composeInitial.quotedHtml, true, false).html
          : `<pre style="font-family:inherit;white-space:pre-wrap;margin:0">${escHtml(composeInitial.quotedText || "")}</pre>`;
        finalBody = `<div>${renderHtml(finalBody)}</div><br/><blockquote type="cite" class="gmail_quote" style="margin:8px 0 0 0;border-left:3px solid #cbd5e1;padding-left:12px;color:#475569;">${qb}</blockquote>`;
      } else finalBody = `${finalBody}\n\n${composeInitial.quotedText || ""}`;
    } else if (isHtml) finalBody = `<div>${renderHtml(finalBody)}</div>`;
    try {
      await onSendMail({
        to: toList.length ? toList : [account?.email || "draft@local"],
        cc: ccList,
        bcc: bccList,
        subject: subject.trim(),
        body: finalBody,
        isHtml,
        importance,
        replyToMessageId: composeInitial?.replyToMessageId,
        replyMode: composeInitial?.mode ?? "new",
        saveAsDraft,
      });
      onCloseCompose();
    } catch (err) {
      setComposeError(err instanceof Error ? err.message : "Не удалось отправить письмо");
    }
  }

  useEffect(() => {
    if (!composeOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (contactModalTarget !== null || getOpenModalCount() > 0) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseCompose();
      } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !sending) {
        e.preventDefault();
        void submitCompose(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!account || account.status === "disconnected") {
    return (
      <div
        data-testid="mail-panel-unconnected"
        className="flex flex-1 items-center justify-center p-6"
      >
        <div className="max-w-sm rounded-xl border border-white/[0.08] bg-surface p-7 text-center space-y-4">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-surface-elevated text-slate-300">
            <Mail className="h-5 w-5" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-[15px] font-semibold text-white">Корпоративная почта</h2>
            <p className="text-xs leading-relaxed text-slate-400">
              Подключите учётную запись Exchange, чтобы читать и отправлять письма, работать с
              папками и назначать встречи прямо из LSM.Comms.
            </p>
          </div>
          <button
            type="button"
            data-testid="mail-connect-exchange-btn"
            onClick={onOpenExchangeSettings}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-4 text-xs font-medium text-white hover:bg-accent-hover transition"
          >
            <Server className="h-3.5 w-3.5" />
            Подключить Exchange
          </button>
        </div>
      </div>
    );
  }

  const latestInThread = displayedMessages[displayedMessages.length - 1] ?? selectedMessage;
  const allExpanded =
    displayedMessages.length > 0 && displayedMessages.every((m) => expandedIds.has(m.id));
  const composeModeLabel =
    composeInitial?.mode === "reply_all"
      ? "Ответ всем"
      : composeInitial?.mode === "reply"
        ? "Ответ"
        : composeInitial?.mode === "forward"
          ? "Пересылка"
          : "Новое письмо";

  return (
    <div data-testid="mail-panel" className="relative flex flex-1 min-h-0 flex-col bg-canvas">
      {composeOpen ? (
        <form
          data-testid="mail-compose-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submitCompose(false);
          }}
          className="flex flex-1 min-h-0 flex-col"
        >
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-surface px-5 py-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <PenSquare className="h-4 w-4 text-sky-400" />
              <span>{composeModeLabel}</span>
              <span className="text-xs font-normal text-slate-400">({account.email})</span>
            </div>
            <div className="flex items-center gap-2">
              <select
                data-testid="mail-compose-importance"
                value={importance}
                onChange={(e) => setImportance(e.target.value as ExchangeMailImportance)}
                title="Важность письма"
                className="rounded-lg border border-white/10 bg-surface-elevated px-2 py-1 text-xs text-slate-200 focus:outline-none"
              >
                <option value="normal">Обычная важность</option>
                <option value="high">Высокая важность</option>
                <option value="low">Низкая важность</option>
              </select>
              <div className="inline-flex rounded-lg bg-canvas p-0.5 text-[11px]">
                {(["html", "text"] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setComposeFormat(fmt)}
                    className={`rounded-md px-2 py-1 font-medium transition ${composeFormat === fmt ? "bg-selection text-white" : "text-slate-400 hover:text-slate-200"}`}
                  >
                    {fmt === "html" ? "HTML" : "Текст"}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={onCloseCompose}
                className="rounded-full p-1 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="lsm-scroll flex-1 min-h-0 overflow-y-auto p-5 space-y-3">
            {composeError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
                {composeError}
              </div>
            )}
            <RecipientPickerInput
              label="Кому"
              emails={toList}
              onChange={setToList}
              contacts={contacts}
              recentContacts={recentContacts}
              testId="mail-compose-to"
              pickerBtnTestId="mail-compose-to-contacts-btn"
              onOpenContactModal={() => setContactModalTarget("to")}
            />
            <div className="flex items-center gap-2 text-[11px]">
              {!showCc && (
                <button
                  type="button"
                  data-testid="mail-compose-show-cc-btn"
                  onClick={() => setShowCc(true)}
                  className="rounded-md bg-white/[0.06] px-2 py-0.5 text-slate-300 hover:bg-white/[0.12] transition"
                >
                  + Копия (CC)
                </button>
              )}
              {!showBcc && (
                <button
                  type="button"
                  data-testid="mail-compose-show-bcc-btn"
                  onClick={() => setShowBcc(true)}
                  className="rounded-md bg-white/[0.06] px-2 py-0.5 text-slate-300 hover:bg-white/[0.12] transition"
                >
                  + Скрытая копия (BCC)
                </button>
              )}
            </div>
            {showCc && (
              <RecipientPickerInput
                label="Копия (CC)"
                emails={ccList}
                onChange={setCcList}
                contacts={contacts}
                recentContacts={recentContacts}
                testId="mail-compose-cc"
                pickerBtnTestId="mail-compose-cc-contacts-btn"
                onOpenContactModal={() => setContactModalTarget("cc")}
              />
            )}
            {showBcc && (
              <RecipientPickerInput
                label="Скрытая копия (BCC)"
                emails={bccList}
                onChange={setBccList}
                contacts={contacts}
                recentContacts={recentContacts}
                testId="mail-compose-bcc"
                pickerBtnTestId="mail-compose-bcc-contacts-btn"
                onOpenContactModal={() => setContactModalTarget("bcc")}
              />
            )}
            <div>
              <label htmlFor="mail-compose-subject" className="mb-1 block text-xs text-slate-400">
                Тема
              </label>
              <input
                id="mail-compose-subject"
                type="text"
                required
                data-testid="mail-compose-subject"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Тема письма"
                className="w-full rounded-xl border border-white/[0.08] bg-surface px-3.5 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="mail-compose-body" className="text-xs text-slate-400">
                  Сообщение
                </label>
                {composeFormat === "html" && (
                  <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-surface p-0.5">
                    {(
                      [
                        ["Жирный", "<b>", "</b>", "текст", Bold],
                        ["Курсив", "<i>", "</i>", "текст", Italic],
                        ["Подчёркнутый", "<u>", "</u>", "текст", Underline],
                        ["Список", "<ul><li>", "</li></ul>", "пункт", List],
                        ["Цитата", "<blockquote>", "</blockquote>", "цитата", Quote],
                      ] as const
                    ).map(([t, p, s, f, Icon]) => (
                      <button
                        key={t}
                        type="button"
                        title={t}
                        onClick={() => applyFormatSnippet(p, s, f)}
                        className="rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white"
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <textarea
                id="mail-compose-body"
                ref={bodyTextareaRef}
                rows={10}
                data-testid="mail-compose-body"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Текст письма..."
                className="w-full rounded-xl border border-white/[0.08] bg-surface px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none"
              />
            </div>
            {(composeInitial?.quotedText || composeInitial?.quotedHtml) && (
              <div className="rounded-xl border border-white/[0.06] bg-surface-subtle p-3 space-y-2">
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="mail-compose-include-quote-checkbox"
                    checked={includeQuote}
                    onChange={(e) => setIncludeQuote(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-[#3390ec]"
                  />
                  <span>Включить цитату исходного письма</span>
                </label>
                {includeQuote && composeInitial.quotedText && (
                  <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg bg-canvas p-2.5 text-[11px] text-slate-400">
                    {composeInitial.quotedText}
                  </pre>
                )}
              </div>
            )}
          </div>
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] bg-surface px-5 py-3">
            <button
              type="button"
              data-testid="mail-compose-draft-btn"
              disabled={sending}
              onClick={() => void submitCompose(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-surface-elevated px-3.5 py-2 text-xs font-medium text-slate-200 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              Сохранить в черновики
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onCloseCompose}
                className="rounded-xl border border-white/10 bg-surface-elevated px-4 py-2 text-xs font-medium text-slate-200"
              >
                Отмена
              </button>
              <button
                type="submit"
                data-testid="mail-compose-send-btn"
                disabled={sending}
                className="inline-flex items-center gap-2 rounded-xl bg-accent px-5 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
              >
                {sending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                Отправить через Exchange
              </button>
            </div>
          </div>
        </form>
      ) : selectedMessage && latestInThread ? (
        <div data-testid="mail-reader" className="flex flex-1 min-h-0 flex-col">
          <div className="shrink-0 border-b border-white/[0.06] bg-surface px-5 py-3.5 space-y-2.5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-base font-semibold text-white break-words">
                    {latestInThread.subject}
                  </h1>
                  {mailSettings.groupByConversation && displayedMessages.length > 1 && (
                    <span
                      data-testid="mail-reader-thread-badge"
                      className="inline-flex items-center gap-1 rounded-full border border-sky-500/35 bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-300"
                    >
                      <Layers className="h-3 w-3" />
                      {displayedMessages.length} в переписке
                    </span>
                  )}
                  {threadLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  data-testid="mail-reply-btn"
                  onClick={() => onReply(latestInThread, "reply")}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${mailSettings.defaultReplyAction === "reply" ? "bg-accent text-white hover:bg-accent-hover" : "border border-white/10 bg-surface-elevated text-slate-200"}`}
                >
                  <Reply className="h-3.5 w-3.5" />
                  Ответить
                </button>
                <button
                  type="button"
                  data-testid="mail-reply-all-btn"
                  onClick={() => onReply(latestInThread, "reply_all")}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${mailSettings.defaultReplyAction === "reply_all" ? "bg-accent text-white hover:bg-accent-hover" : "border border-white/10 bg-surface-elevated text-slate-200"}`}
                >
                  <ReplyAll className="h-3.5 w-3.5" />
                  Ответить всем
                </button>
                <button
                  type="button"
                  data-testid="mail-forward-btn"
                  onClick={() => onReply(latestInThread, "forward")}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-surface-elevated px-2.5 py-1.5 text-xs font-medium text-slate-200 transition"
                >
                  <Forward className="h-3.5 w-3.5" />
                  Переслать
                </button>
                <button
                  type="button"
                  data-testid="mail-schedule-meeting-btn"
                  onClick={() => onScheduleMeetingFromMail(latestInThread)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/35 bg-sky-500/15 px-2.5 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/25 transition"
                >
                  <CalendarPlus className="h-3.5 w-3.5" />
                  Встреча
                </button>
                <div className="relative inline-flex items-center">
                  <FolderInput className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-slate-400" />
                  <select
                    data-testid="mail-move-folder-select"
                    value=""
                    onChange={(e) => {
                      if (e.target.value) void onMoveMessage(latestInThread, e.target.value);
                    }}
                    title="Переместить письмо в папку"
                    className="rounded-xl border border-white/10 bg-surface-elevated py-1.5 pl-7 pr-2 text-xs text-slate-200 focus:outline-none cursor-pointer"
                  >
                    <option value="">В папку...</option>
                    {folders
                      .filter((f) => f.id !== latestInThread.folder)
                      .map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                  </select>
                </div>
                <button
                  type="button"
                  data-testid="mail-delete-btn"
                  onClick={() => void onDeleteMessage(latestInThread)}
                  title={
                    latestInThread.folder === "deleteditems"
                      ? "Удалить навсегда"
                      : "Переместить в Удалённые"
                  }
                  className="rounded-xl border border-white/10 bg-surface-elevated p-1.5 text-slate-300 hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-300 transition"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
                {displayedMessages.length > 1 && (
                  <button
                    type="button"
                    data-testid="mail-toggle-expand-all-btn"
                    onClick={() =>
                      setExpandedIds(
                        allExpanded
                          ? new Set([latestInThread.id])
                          : new Set(displayedMessages.map((m) => m.id)),
                      )
                    }
                    title={allExpanded ? "Свернуть ранние письма" : "Развернуть всю переписку"}
                    className="rounded-xl border border-white/10 bg-surface-elevated p-1.5 text-slate-300 transition"
                  >
                    {allExpanded ? (
                      <ChevronsDownUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronsUpDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
          <div
            data-testid="mail-reader-scroll"
            className="lsm-scroll flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3"
          >
            <div className="mx-auto max-w-4xl space-y-3">
              {displayedMessages.map((msg) => {
                const isExp = expandedIds.has(msg.id);
                const senderRow = (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="font-semibold text-white">
                      {msg.fromName || msg.fromEmail || "Неизвестный отправитель"}
                    </span>
                    {msg.fromEmail && msg.fromName && msg.fromName !== msg.fromEmail && (
                      <span className="text-slate-400">&lt;{msg.fromEmail}&gt;</span>
                    )}
                    {msg.folder === "sentitems" && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.2 text-[10px] font-medium text-emerald-300">
                        Отправлено
                      </span>
                    )}
                    {msg.importance === "high" && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-rose-500/15 px-1.5 py-0.2 text-[10px] font-medium text-rose-300">
                        <AlertCircle className="h-2.5 w-2.5" />
                        Важно
                      </span>
                    )}
                    {!msg.isRead && (
                      <span className="rounded bg-sky-500/20 px-1.5 py-0.2 text-[10px] font-medium text-sky-300">
                        Новое
                      </span>
                    )}
                  </div>
                );
                const previewLine = !isExp ? (
                  <p className="mt-0.5 truncate text-xs text-slate-400">
                    {msg.bodyPreview || msg.bodyText || "(Пустое сообщение)"}
                  </p>
                ) : null;
                return (
                  <div
                    key={msg.id}
                    data-testid={`mail-thread-message-${msg.id}`}
                    className={`rounded-2xl border transition ${isExp ? "border-white/[0.08] bg-surface/95 shadow-md" : "border-white/[0.05] bg-surface/55 hover:bg-surface-elevated/80"}`}
                  >
                    <div className="flex items-start justify-between gap-3 px-4 py-3.5">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <div
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-xs font-semibold text-white ${getAvatarGradient(msg.fromName || msg.fromEmail || "Mail")}`}
                        >
                          {getInitials(msg.fromName || msg.fromEmail || "M")}
                        </div>
                        <div className="min-w-0 flex-1">
                          {displayedMessages.length > 1 ? (
                            <button
                              type="button"
                              aria-expanded={isExp}
                              onClick={() =>
                                setExpandedIds((p) => {
                                  const n = new Set(p);
                                  if (n.has(msg.id)) n.delete(msg.id);
                                  else n.add(msg.id);
                                  return n;
                                })
                              }
                              className="w-full text-left cursor-pointer"
                            >
                              {senderRow}
                              {previewLine}
                            </button>
                          ) : (
                            <>
                              {senderRow}
                              {previewLine}
                            </>
                          )}
                          {isExp && (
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
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 text-[11px] text-slate-400">
                        {msg.hasAttachments && <Paperclip className="h-3.5 w-3.5 text-slate-400" />}
                        <span className="tabular-nums">
                          {new Date(msg.receivedAt).toLocaleString("ru-RU", {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                        {isExp && (
                          <div className="flex items-center gap-1 ml-1">
                            {(
                              [
                                ["Ответить", "reply", Reply],
                                ["Ответить всем", "reply_all", ReplyAll],
                                ["Переслать", "forward", Forward],
                              ] as const
                            ).map(([lbl, mode, Icon]) => (
                              <button
                                key={mode}
                                type="button"
                                onClick={() => onReply(msg, mode)}
                                title={lbl}
                                className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white transition"
                              >
                                <Icon className="h-3.5 w-3.5" />
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => onToggleRead(msg)}
                              title={msg.isRead ? "Отметить непрочитанным" : "Отметить прочитанным"}
                              className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white transition"
                            >
                              {msg.isRead ? (
                                <Mail className="h-3.5 w-3.5" />
                              ) : (
                                <MailOpen className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    {isExp && (
                      <div className="border-t border-white/[0.05] px-4 py-4">
                        <EmailHtmlRenderer
                          messageId={msg.id}
                          bodyHtml={msg.bodyHtml}
                          bodyText={msg.bodyText}
                          bodyPreview={msg.bodyPreview}
                          attachments={msg.attachments}
                          hasAttachments={msg.hasAttachments}
                          defaultTheme={mailSettings.readerTheme}
                          autoLoadExternalImages={mailSettings.autoLoadExternalImages}
                          collapseQuotedText={mailSettings.collapseQuotedText}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center p-6">
          <EmptyState
            tone="sky"
            icon={<Mail className="h-6 w-6" />}
            title="Корпоративная почта"
            description="Выберите переписку слева или напишите новое письмо через Exchange."
            primaryAction={
              onOpenCompose
                ? {
                    label: "Написать письмо",
                    icon: <PenSquare className="h-3.5 w-3.5" />,
                    onClick: onOpenCompose,
                  }
                : undefined
            }
          />
        </div>
      )}
      <ContactPickerModal
        open={contactModalTarget !== null}
        targetField={contactModalTarget ?? "to"}
        contacts={contacts}
        alreadySelected={
          contactModalTarget === "cc" ? ccList : contactModalTarget === "bcc" ? bccList : toList
        }
        alreadySelectedByTarget={{ to: toList, cc: ccList, bcc: bccList }}
        onClose={() => setContactModalTarget(null)}
        onConfirm={(target, picked) => {
          const merge = (prev: string[]) => [
            ...prev,
            ...picked.filter((e) => !prev.some((x) => x.toLowerCase() === e.toLowerCase())),
          ];
          if (target === "to") setToList(merge);
          if (target === "cc") {
            setShowCc(true);
            setCcList(merge);
          }
          if (target === "bcc") {
            setShowBcc(true);
            setBccList(merge);
          }
        }}
      />
      {mailSettingsOpen && (
        <Suspense fallback={null}>
          <MailSettingsModal
            open
            settings={mailSettings}
            saving={mailSettingsSaving}
            onClose={onCloseMailSettings}
            onSave={onSaveMailSettings}
          />
        </Suspense>
      )}
    </div>
  );
}
