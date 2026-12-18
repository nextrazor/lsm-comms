import type { AttachmentDTO } from "@lsm/shared/client";
import {
  ArrowUpRight,
  Download,
  ExternalLink,
  FileAudio,
  FileText,
  Film,
  Image as ImageIcon,
  Link2,
  Loader2,
  Phone,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, type ConversationAttachmentItemDTO, type ConversationLinkItemDTO } from "../../api";
import { BackPriority, useWebBackHandler } from "../../hooks/useMobileBackNav";
import { isSafeHttpUrl } from "../../lib/uiHelpers";
import { type CallArtifactTargetTab, ConversationCallsSection } from "./ConversationCallsSection";
import { formatFileSize, withAuthToken } from "./chatUtils";

export type SharedMediaTab = "media" | "files" | "links" | "calls";
const PAGE_LIMIT = 40;
const formatShortDate = (iso: string) =>
  new Date(iso).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

export interface SharedMediaDrawerProps {
  open: boolean;
  onClose: () => void;
  conversationId: string;
  conversationType?: "dm" | "group" | "channel" | "meeting";
  token: string;
  showCallsTab?: boolean;
  initialTab?: SharedMediaTab;
  onTabChange?: (tab: SharedMediaTab) => void;
  onOpenLightbox: (att: AttachmentDTO) => void;
  onJumpToMessage: (messageId: string) => void;
  onOpenCallArtifacts?: (callId: string, tab: CallArtifactTargetTab) => void;
  onStartCall?: () => void;
}

export function SharedMediaDrawer({
  open,
  onClose,
  conversationId,
  conversationType,
  token,
  showCallsTab = false,
  initialTab = "media",
  onTabChange,
  onOpenLightbox,
  onJumpToMessage,
  onOpenCallArtifacts,
  onStartCall,
}: SharedMediaDrawerProps) {
  const [activeTab, setActiveTab] = useState<SharedMediaTab>(initialTab);
  useEffect(() => {
    if (open) setActiveTab(initialTab === "calls" && !showCallsTab ? "media" : initialTab);
  }, [open, initialTab, showCallsTab]);
  useWebBackHandler(
    () => {
      onClose();
      return true;
    },
    { enabled: open, priority: BackPriority.OVERLAY },
  );
  const [mediaItems, setMediaItems] = useState<ConversationAttachmentItemDTO[]>([]);
  const [fileItems, setFileItems] = useState<ConversationAttachmentItemDTO[]>([]);
  const [linkItems, setLinkItems] = useState<ConversationLinkItemDTO[]>([]);
  const [hasMoreByTab, setHasMoreByTab] = useState<Record<"media" | "files" | "links", boolean>>({
    media: false,
    files: false,
    links: false,
  });
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTab = useCallback(
    async (tab: "media" | "files" | "links", beforeCursor?: string) => {
      if (beforeCursor) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await api.listConversationAttachments(token, conversationId, {
          kind: tab,
          limit: PAGE_LIMIT,
          before: beforeCursor,
        });
        if (res.kind === "links") {
          setLinkItems((p) => (beforeCursor ? [...p, ...res.items] : res.items));
          setHasMoreByTab((p) => ({ ...p, links: res.items.length >= PAGE_LIMIT }));
        } else if (res.kind === "media") {
          setMediaItems((p) => (beforeCursor ? [...p, ...res.items] : res.items));
          setHasMoreByTab((p) => ({ ...p, media: res.items.length >= PAGE_LIMIT }));
        } else {
          setFileItems((p) => (beforeCursor ? [...p, ...res.items] : res.items));
          setHasMoreByTab((p) => ({ ...p, files: res.items.length >= PAGE_LIMIT }));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось загрузить материалы");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [conversationId, token],
  );

  useEffect(() => {
    if (!open || activeTab === "calls") return;
    setMediaItems([]);
    setFileItems([]);
    setLinkItems([]);
    void loadTab(activeTab);
  }, [open, activeTab, loadTab]);

  if (!open) return null;

  function handleLoadMore() {
    if (loadingMore || activeTab === "calls") return;
    const list = activeTab === "media" ? mediaItems : activeTab === "files" ? fileItems : linkItems;
    const last = list[list.length - 1];
    if (last) void loadTab(activeTab, `${last.createdAt}|${last.id}`);
  }

  return (
    <aside
      data-testid="shared-media-drawer"
      className="flex h-full w-full sm:w-[348px] lg:w-96 shrink-0 flex-col border-l border-line bg-surface text-fg"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="text-sm font-semibold text-fg">
          {activeTab === "calls" ? "История звонков" : "Материалы чата"}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть материалы"
          className="rounded-full p-1 text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div
        className={`grid gap-1 border-b border-line bg-surface-subtle p-1.5 ${showCallsTab ? "grid-cols-4" : "grid-cols-3"}`}
      >
        {(
          [
            { id: "media", label: "Медиа", icon: <ImageIcon className="h-3.5 w-3.5" /> },
            { id: "files", label: "Файлы", icon: <FileText className="h-3.5 w-3.5" /> },
            { id: "links", label: "Ссылки", icon: <Link2 className="h-3.5 w-3.5" /> },
            ...(showCallsTab
              ? [{ id: "calls" as const, label: "Звонки", icon: <Phone className="h-3.5 w-3.5" /> }]
              : []),
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            data-testid={`shared-media-tab-${tab.id}`}
            onClick={() => {
              setActiveTab(tab.id);
              onTabChange?.(tab.id);
            }}
            className={`inline-flex items-center justify-center gap-1 rounded-xl px-1.5 py-1.5 text-[11.5px] font-medium transition-colors cursor-pointer ${activeTab === tab.id ? "bg-accent-fill text-white shadow-sm" : "text-fg-muted hover:bg-surface-hover hover:text-fg"}`}
          >
            {tab.icon}
            <span className="truncate">{tab.label}</span>
          </button>
        ))}
      </div>

      <div className="lsm-scroll flex-1 overflow-y-auto p-3">
        {activeTab === "calls" ? (
          <ConversationCallsSection
            conversationId={conversationId}
            conversationType={conversationType}
            token={token}
            onOpenCallArtifacts={onOpenCallArtifacts}
            onStartCall={onStartCall}
          />
        ) : (
          <>
            {error && (
              <div className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
                {error}
              </div>
            )}
            {loading ? (
              <div className="flex h-40 items-center justify-center gap-2 text-xs text-fg-muted">
                <Loader2 className="h-4 w-4 animate-spin text-accent" />
                <span>Загрузка…</span>
              </div>
            ) : activeTab === "media" ? (
              mediaItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-fg-dim">
                  В этом чате пока нет фото и видео
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-1.5">
                  {mediaItems.map((item) => (
                    <div
                      key={item.id}
                      className="group relative aspect-square overflow-hidden rounded-xl border border-line bg-canvas"
                    >
                      {item.kind === "image" ? (
                        <button
                          type="button"
                          onClick={() => onOpenLightbox(item)}
                          className="block h-full w-full cursor-pointer"
                        >
                          <img
                            src={withAuthToken(item.url, token)}
                            alt={item.fileName}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover transition-transform group-hover:scale-105"
                          />
                        </button>
                      ) : (
                        <a
                          href={withAuthToken(item.url, token)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex h-full w-full flex-col items-center justify-center gap-1 bg-black/50 p-1 text-center text-[10px] text-slate-200 hover:bg-black/70"
                        >
                          <Film className="h-5 w-5 text-sky-400" />
                          <span className="line-clamp-2 break-all">{item.fileName}</span>
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onJumpToMessage(item.messageId);
                        }}
                        title="Перейти к сообщению"
                        className="absolute right-1 top-1 rounded-full bg-black/70 p-1 text-slate-200 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-accent hover:text-white"
                      >
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )
            ) : activeTab === "files" ? (
              fileItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-fg-dim">
                  В этом чате пока нет файлов и голосовых
                </div>
              ) : (
                <div className="space-y-2">
                  {fileItems.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-line bg-canvas p-2.5 transition-colors hover:border-line-strong"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          {item.kind === "audio" ? (
                            <FileAudio className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <FileText className="h-5 w-5 shrink-0 text-sky-600 dark:text-sky-400" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-medium text-fg">
                              {item.fileName}
                            </div>
                            <div className="mt-0.5 text-[11px] text-fg-muted">
                              {formatFileSize(item.sizeBytes)} · {item.senderName}
                            </div>
                            <div className="text-[10px] text-fg-dim">
                              {formatShortDate(item.createdAt)}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onJumpToMessage(item.messageId)}
                            title="Перейти к сообщению"
                            className="rounded-lg border border-line bg-tint p-1.5 text-fg-secondary hover:bg-surface-hover hover:text-fg"
                          >
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </button>
                          <a
                            href={withAuthToken(item.url, token, true)}
                            download={item.fileName}
                            title="Скачать"
                            className="rounded-lg border border-line bg-tint p-1.5 text-accent hover:bg-accent-soft"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </a>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : linkItems.length === 0 ? (
              <div className="py-12 text-center text-xs text-fg-dim">
                В этом чате пока нет ссылок
              </div>
            ) : (
              <div className="space-y-2">
                {linkItems.map((item) => {
                  const safeUrls = item.urls.filter((u) => isSafeHttpUrl(u));
                  const previewMap = new Map(item.linkPreviews.map((p) => [p.url, p]));
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-line bg-canvas p-2.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-fg-muted">
                        <span className="truncate font-medium text-accent">{item.senderName}</span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span>{formatShortDate(item.createdAt)}</span>
                          <button
                            type="button"
                            onClick={() => onJumpToMessage(item.messageId)}
                            title="Перейти к сообщению"
                            className="rounded-md p-1 text-fg-muted hover:bg-surface-hover hover:text-fg"
                          >
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="space-y-1">
                        {safeUrls.map((url) => (
                          <a
                            key={url}
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-start justify-between gap-2 rounded-lg border border-line bg-tint px-2.5 py-1.5 text-xs hover:bg-surface-hover"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-medium text-fg">
                                {previewMap.get(url)?.title || url}
                              </div>
                              <div className="truncate text-[11px] text-accent">{url}</div>
                            </div>
                            <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fg-muted" />
                          </a>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {hasMoreByTab[activeTab] && !loading && (
              <div className="mt-3 flex justify-center">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={handleLoadMore}
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas px-3 py-1 text-xs font-medium text-accent hover:bg-surface-hover disabled:opacity-50"
                >
                  {loadingMore && <Loader2 className="h-3 w-3 animate-spin" />}Загрузить ещё
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
