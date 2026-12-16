import { type ConversationSummaryDTO, isPlushkinDm } from "@lsm/shared/client";
import {
  Check,
  ChevronDown,
  Download,
  History,
  Loader2,
  MessageSquarePlus,
  Pencil,
  Phone,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api";
import { resolveCallButtonAction } from "../../lib/chatTelegramHelpers";
import { useDismissible } from "../ui/Primitives";

export async function openPlushkinBotDm(
  token: string,
  setConversations: (updater: (prev: ConversationSummaryDTO[]) => ConversationSummaryDTO[]) => void,
  onOpened: (conv: ConversationSummaryDTO) => void,
): Promise<void> {
  try {
    const res = await api.openPlushkinChat(token);
    setConversations((prev) =>
      prev.some((c) => c.id === res.conversation.id)
        ? prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
        : [res.conversation, ...prev],
    );
    onOpened(res.conversation);
  } catch {
    /* ignore */
  }
}

export function ConversationPrimaryHeaderAction({
  conversation,
  token,
  conversations,
  startingCall,
  canUseGroupVideoChat = true,
  onStartDirectCall,
  onStartGroupVideoChat,
  onOpenThread,
  onUpdateThread,
}: {
  conversation: ConversationSummaryDTO | null | undefined;
  token: string | null;
  conversations: ConversationSummaryDTO[];
  startingCall: boolean;
  canUseGroupVideoChat?: boolean;
  onStartDirectCall: (id: string) => void;
  onStartGroupVideoChat?: (id: string, withVideo: boolean) => void;
  onOpenThread: (conv: ConversationSummaryDTO) => void;
  onUpdateThread: (conv: ConversationSummaryDTO) => void;
}) {
  if (!conversation) return null;
  if (isPlushkinDm(conversation) && token) {
    return (
      <PlushkinThreadBar
        token={token}
        activeConversation={conversation}
        conversations={conversations}
        onOpenThread={onOpenThread}
        onUpdateThread={onUpdateThread}
      />
    );
  }
  const action = resolveCallButtonAction(conversation.type, canUseGroupVideoChat);
  if (!action) return null;
  const label = action === "group_audio" ? "Аудиочат группы" : "Позвонить";
  return (
    <button
      type="button"
      data-testid="direct-call-btn"
      disabled={startingCall}
      onClick={() =>
        action === "group_audio" && onStartGroupVideoChat
          ? onStartGroupVideoChat(conversation.id, false)
          : onStartDirectCall(conversation.id)
      }
      title={label}
      aria-label={label}
      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-fg-muted transition-colors hover:bg-tint-strong hover:text-fg disabled:opacity-50"
    >
      {startingCall ? <Loader2 className="h-4 w-4 animate-spin" /> : <Phone className="h-4 w-4" />}
    </button>
  );
}

function PlushkinThreadBar({
  token,
  activeConversation,
  conversations,
  onOpenThread,
  onUpdateThread,
}: {
  token: string;
  activeConversation: ConversationSummaryDTO;
  conversations: ConversationSummaryDTO[];
  onOpenThread: (conv: ConversationSummaryDTO) => void;
  onUpdateThread: (conv: ConversationSummaryDTO) => void;
}) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [search, setSearch] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [remoteThreads, setRemoteThreads] = useState<ConversationSummaryDTO[]>([]);
  const menuRef = useRef<HTMLDivElement>(null);
  useDismissible(open, () => {
    setOpen(false);
    setRenamingId(null);
    setConfirmDeleteId(null);
  }, [menuRef]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    void api
      .listPlushkinThreads(token)
      .then((res) => {
        if (!active) return;
        setRemoteThreads(res.threads);
        const cur = res.threads.find((t) => t.id === activeConversation.id);
        if (cur && cur.title !== activeConversation.title) onUpdateThread(cur);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [token, activeConversation.id, activeConversation.title, onUpdateThread]);

  const handleToggleMenu = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next && token) {
        void api
          .listPlushkinThreads(token)
          .then((res) => setRemoteThreads(res.threads))
          .catch(() => {});
      }
      return next;
    });
  };

  const primaryIds = useMemo(
    () => new Set(conversations.filter(isPlushkinDm).map((c) => c.id)),
    [conversations],
  );

  const threads = useMemo(() => {
    const byId = new Map<string, ConversationSummaryDTO>();
    for (const c of conversations) {
      if (isPlushkinDm(c)) byId.set(c.id, c);
    }
    byId.set(activeConversation.id, activeConversation);
    for (const c of remoteThreads) byId.set(c.id, c);
    return Array.from(byId.values()).sort(
      (a, b) =>
        Date.parse(b.lastMessage?.createdAt ?? b.createdAt) -
        Date.parse(a.lastMessage?.createdAt ?? a.createdAt),
    );
  }, [conversations, activeConversation, remoteThreads]);

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        (t.lastMessage?.content ?? "").toLowerCase().includes(q),
    );
  }, [threads, search]);

  const handleCreate = async () => {
    if (creating || !token) return;
    setCreating(true);
    setActionError(null);
    try {
      const res = await api.createPlushkinThread(token);
      setRemoteThreads((prev) => [
        res.conversation,
        ...prev.filter((t) => t.id !== res.conversation.id),
      ]);
      setOpen(false);
      onOpenThread(res.conversation);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Не удалось создать новый диалог");
    } finally {
      setCreating(false);
    }
  };

  const handleCommitRename = async (threadId: string) => {
    const nextTitle = renameDraft.trim();
    if (!nextTitle || busyId) {
      setRenamingId(null);
      return;
    }
    setBusyId(threadId);
    setActionError(null);
    try {
      const res = await api.renamePlushkinThread(token, threadId, nextTitle);
      setRemoteThreads((prev) => prev.map((t) => (t.id === threadId ? res.conversation : t)));
      onUpdateThread(res.conversation);
      setRenamingId(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Не удалось переименовать диалог");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (threadId: string) => {
    if (busyId || primaryIds.has(threadId)) return;
    setBusyId(threadId);
    setActionError(null);
    try {
      await api.deletePlushkinThread(token, threadId);
      const remaining = threads.filter((t) => t.id !== threadId);
      setRemoteThreads((prev) => prev.filter((t) => t.id !== threadId));
      setConfirmDeleteId(null);
      if (activeConversation.id === threadId && remaining[0]) {
        onOpenThread(remaining[0]);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Не удалось удалить диалог");
    } finally {
      setBusyId(null);
    }
  };

  const handleExportMarkdown = async () => {
    if (exporting || !token) return;
    setExporting(true);
    setActionError(null);
    try {
      const res = await api.listMessages(token, activeConversation.id, { limit: 100 });
      const ordered = [...res.messages].filter((m) => !m.deletedAt);
      const header = `# ${activeConversation.title || "Диалог с Плюшкиным"}\n\n`;
      const body = ordered
        .map((m) => {
          const author = m.senderRole === "ai_agent" ? "Плюшкин" : m.senderName;
          const time = new Date(m.createdAt).toLocaleString("ru-RU", {
            day: "2-digit",
            month: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
          });
          return `### ${author} (${time})\n\n${m.content}`;
        })
        .join("\n\n---\n\n");
      const blob = new Blob([`${header}${body}\n`], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `plushkin-chat-${activeConversation.id.slice(0, 8)}.md`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Не удалось экспортировать диалог");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex items-center gap-1.5" data-testid="plushkin-thread-controls">
      <div className="relative" ref={menuRef}>
        <button
          type="button"
          data-testid="plushkin-threads-toggle"
          aria-expanded={open}
          onClick={handleToggleMenu}
          title="История диалогов с Плюшкиным"
          className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
            open
              ? "border-accent/45 bg-accent-soft text-accent"
              : "border-line bg-tint text-fg-secondary hover:bg-tint-strong hover:text-fg"
          }`}
        >
          <History className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Диалоги</span>
          {threads.length > 0 && (
            <span className="rounded-full bg-surface px-1.5 py-0.25 text-[10px] font-semibold text-fg-muted">
              {threads.length}
            </span>
          )}
          <ChevronDown className="h-3 w-3 opacity-70" />
        </button>

        {open && (
          <div
            data-testid="plushkin-threads-menu"
            className="lsm-floating-surface animate-lsm-pop absolute right-0 top-full z-40 mt-1.5 w-80 overflow-hidden rounded-xl border border-accent/25 bg-surface shadow-[0_22px_55px_rgba(0,0,0,0.68)] ring-1 ring-black/35"
          >
            <div className="flex items-center justify-between border-b border-line px-3 py-2">
              <span className="text-[11px] font-semibold text-fg">История Плюшкина</span>
              <button
                type="button"
                disabled={creating}
                onClick={() => void handleCreate()}
                className="inline-flex items-center gap-1 rounded-md bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent hover:bg-accent hover:text-white transition-colors"
              >
                <MessageSquarePlus className="h-3 w-3" />
                <span>Новый</span>
              </button>
            </div>
            <div className="border-b border-line px-2.5 py-1.5">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2 h-3 w-3 text-fg-dim" />
                <input
                  type="text"
                  data-testid="plushkin-threads-search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Поиск по диалогам…"
                  className="h-7 w-full rounded-lg border border-line bg-surface pl-7 pr-6 text-[11px] text-fg placeholder:text-fg-dim focus:border-accent/50 focus:outline-none"
                />
                {search && (
                  <button
                    type="button"
                    aria-label="Очистить поиск"
                    onClick={() => setSearch("")}
                    className="absolute right-1.5 text-fg-muted hover:text-fg"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
            {actionError && (
              <div className="mx-2.5 mt-1.5 flex items-center justify-between gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/12 px-2 py-1 text-[10.5px] text-rose-600 dark:text-rose-300">
                <span className="truncate">{actionError}</span>
                <button
                  type="button"
                  aria-label="Скрыть ошибку"
                  onClick={() => setActionError(null)}
                  className="shrink-0"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
            <div className="lsm-scroll max-h-72 overflow-y-auto p-1">
              {filteredThreads.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-fg-muted">
                  {search ? "Ничего не найдено" : "Пока один активный диалог"}
                </div>
              ) : (
                filteredThreads.map((t) => {
                  const active = t.id === activeConversation.id;
                  const canDelete = !primaryIds.has(t.id);
                  const isRenaming = renamingId === t.id;
                  const title =
                    t.title && t.title !== "Плюшкин" ? t.title : "Основной диалог с Плюшкиным";
                  return (
                    <div
                      key={t.id}
                      data-testid={`plushkin-thread-item-${t.id}`}
                      className={`group flex items-center gap-1 rounded-lg px-2 py-1.5 transition-colors ${
                        active ? "bg-accent-soft text-fg" : "text-fg-secondary hover:bg-tint"
                      }`}
                    >
                      {isRenaming ? (
                        <form
                          className="flex min-w-0 flex-1 items-center gap-1"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleCommitRename(t.id);
                          }}
                        >
                          <input
                            type="text"
                            data-testid="plushkin-thread-rename-input"
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            maxLength={80}
                            className="h-7 min-w-0 flex-1 rounded-md border border-accent/50 bg-surface px-2 text-xs text-fg focus:outline-none"
                          />
                          <button
                            type="submit"
                            aria-label="Сохранить название"
                            disabled={busyId === t.id}
                            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent text-white hover:bg-accent-hover"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            aria-label="Отменить переименование"
                            onClick={() => setRenamingId(null)}
                            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-tint-strong hover:text-fg"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setOpen(false);
                              onOpenThread(t);
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="truncate text-xs font-medium text-fg">{title}</div>
                            {t.lastMessage?.content && (
                              <div className="mt-0.5 truncate text-[11px] text-fg-muted">
                                {t.lastMessage.content.replace(/^#+\s*/, "").slice(0, 64)}
                              </div>
                            )}
                          </button>
                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              data-testid={`plushkin-thread-rename-${t.id}`}
                              title="Переименовать диалог"
                              aria-label="Переименовать диалог"
                              onClick={() => {
                                setRenamingId(t.id);
                                setRenameDraft(title);
                              }}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-fg-muted opacity-70 transition hover:bg-tint-strong hover:text-fg hover:opacity-100"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            {canDelete &&
                              (confirmDeleteId === t.id ? (
                                <div className="flex items-center gap-0.5 rounded-md border border-rose-500/35 bg-rose-500/12 px-1 py-0.5">
                                  <button
                                    type="button"
                                    data-testid={`plushkin-thread-delete-confirm-${t.id}`}
                                    disabled={busyId === t.id}
                                    onClick={() => void handleDelete(t.id)}
                                    className="rounded px-1 text-[10px] font-semibold text-rose-600 hover:bg-rose-500/20 dark:text-rose-300"
                                  >
                                    Удалить
                                  </button>
                                  <button
                                    type="button"
                                    aria-label="Отменить удаление"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="rounded p-0.5 text-fg-muted hover:text-fg"
                                  >
                                    <X className="h-2.5 w-2.5" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  data-testid={`plushkin-thread-delete-${t.id}`}
                                  disabled={busyId === t.id}
                                  title="Удалить диалог"
                                  aria-label="Удалить диалог"
                                  onClick={() => setConfirmDeleteId(t.id)}
                                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-fg-muted opacity-70 transition hover:bg-danger/15 hover:text-danger hover:opacity-100 disabled:opacity-40"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              ))}
                            {active && (
                              <Check className="ml-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      <button
        type="button"
        data-testid="plushkin-export-chat-md-btn"
        disabled={exporting}
        onClick={() => void handleExportMarkdown()}
        title="Экспортировать диалог в Markdown (.md)"
        aria-label="Экспортировать диалог в Markdown"
        className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-tint px-2 text-[11px] font-medium text-fg-secondary transition-colors hover:bg-tint-strong hover:text-fg disabled:opacity-50"
      >
        {exporting ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Download className="h-3.5 w-3.5" />
        )}
        <span className="hidden lg:inline">.md</span>
      </button>

      <button
        type="button"
        data-testid="plushkin-new-thread-btn"
        disabled={creating}
        onClick={() => void handleCreate()}
        title="Начать новый отдельный диалог с Плюшкиным"
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-accent/35 bg-accent-soft px-2.5 text-xs font-semibold text-accent transition-colors hover:bg-accent hover:text-white disabled:opacity-50"
      >
        <MessageSquarePlus className="h-3.5 w-3.5" />
        <span className="hidden md:inline">Новый чат</span>
      </button>
    </div>
  );
}
