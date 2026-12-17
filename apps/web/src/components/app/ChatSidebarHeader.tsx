import type { FeedbackProduct } from "@lsm/shared/client";
import { PanelLeftClose, PanelLeftOpen, Search, TextSearch, X } from "lucide-react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { NavSection } from "./AppAuthGate";
import { NewFolderIconButton } from "./ChatFoldersBar";
import { ComposeMenuPopover } from "./ComposeMenuPopover";
import { NAV_SECTION_TITLE } from "./WorkspaceShellNav";

export interface ChatSidebarHeaderProps {
  effectiveNav: NavSection;
  isExternalUser: boolean;
  isDesktopViewport: boolean;
  compact: boolean;
  canCollapseToAvatars: boolean;
  composeMenuOpen: boolean;
  setComposeMenuOpen: Dispatch<SetStateAction<boolean>>;
  sidebarSearch: string;
  setSidebarSearch: Dispatch<SetStateAction<string>>;
  searchInputRef: RefObject<HTMLInputElement | null>;
  hasNoFolders: boolean;
  onExpandChatList: () => void;
  onCollapseChatList: () => void;
  onCompactSearch: () => void;
  onOpenCommandPalette: () => void;
  onOpenGlobalSearch: () => void;
  onOpenNewFolder: () => void;
  onNewDm: () => void;
  onNewGroup: () => void;
  onNewChannel: () => void;
  onDiscover: () => void;
  onExternalInvite: () => void;
  onOpenPlushkin: () => void;
  onOpenFeedback?: (product: FeedbackProduct) => void;
}

/**
 * Sidebar header and search bar: shows section title, search, compose menu and—in forum groups
 * on desktop—a toggle between the compact avatar-only rail and the full chat list.
 */
export function ChatSidebarHeader({
  effectiveNav,
  isExternalUser,
  isDesktopViewport,
  compact,
  canCollapseToAvatars,
  composeMenuOpen,
  setComposeMenuOpen,
  sidebarSearch,
  setSidebarSearch,
  searchInputRef,
  hasNoFolders,
  onExpandChatList,
  onCollapseChatList,
  onCompactSearch,
  onOpenCommandPalette,
  onOpenGlobalSearch,
  onOpenNewFolder,
  onNewDm,
  onNewGroup,
  onNewChannel,
  onDiscover,
  onExternalInvite,
  onOpenPlushkin,
  onOpenFeedback,
}: ChatSidebarHeaderProps) {
  const composePopover = effectiveNav === "chats" && !isExternalUser && isDesktopViewport && (
    <ComposeMenuPopover
      open={composeMenuOpen}
      align={compact ? "left" : "right"}
      onToggle={() => setComposeMenuOpen((v) => !v)}
      onNewDm={() => {
        setComposeMenuOpen(false);
        onNewDm();
      }}
      onNewGroup={() => {
        setComposeMenuOpen(false);
        onNewGroup();
      }}
      onNewChannel={() => {
        setComposeMenuOpen(false);
        onNewChannel();
      }}
      onDiscover={() => {
        setComposeMenuOpen(false);
        onDiscover();
      }}
      onExternalInvite={() => {
        setComposeMenuOpen(false);
        onExternalInvite();
      }}
      onOpenPlushkin={() => {
        setComposeMenuOpen(false);
        onOpenPlushkin();
      }}
      onOpenFeedback={onOpenFeedback}
    />
  );

  if (compact && effectiveNav === "chats") {
    return (
      <div
        data-testid="chat-sidebar-compact-header"
        className="hidden md:flex shrink-0 flex-col items-center gap-1.5 border-b border-line px-1.5 py-2"
      >
        <button
          type="button"
          data-testid="chat-list-expand-btn"
          aria-expanded={false}
          onClick={onExpandChatList}
          title="Развернуть список чатов"
          aria-label="Развернуть список чатов"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-fg-muted transition hover:bg-tint-strong hover:text-fg"
        >
          <PanelLeftOpen className="h-4 w-4" />
        </button>
        <button
          type="button"
          data-testid="chat-list-compact-search-btn"
          onClick={onCompactSearch}
          title={isExternalUser ? "Поиск чатов" : "Поиск чатов и контактов"}
          aria-label={isExternalUser ? "Поиск чатов" : "Поиск чатов и контактов"}
          className={`relative flex h-8 w-8 items-center justify-center rounded-lg transition ${
            sidebarSearch.trim()
              ? "bg-accent-soft text-accent"
              : "text-fg-muted hover:bg-tint-strong hover:text-fg"
          }`}
        >
          <Search className="h-4 w-4" />
          {sidebarSearch.trim() && (
            <span
              aria-hidden="true"
              className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-accent"
            />
          )}
        </button>
        {composePopover}
      </div>
    );
  }

  return (
    <>
      {effectiveNav !== "calendar" && (
        <div className="hidden md:flex h-12 shrink-0 items-center justify-between px-3.5 pt-1">
          <h2 className="text-[15px] font-semibold tracking-tight text-fg">
            {NAV_SECTION_TITLE[effectiveNav]}
          </h2>
          <div className="flex items-center gap-1">
            {canCollapseToAvatars && effectiveNav === "chats" && (
              <button
                type="button"
                data-testid="chat-list-collapse-btn"
                aria-expanded={true}
                onClick={onCollapseChatList}
                title="Свернуть список чатов до аватарок"
                aria-label="Свернуть список чатов до аватарок"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-fg-muted transition hover:bg-tint hover:text-fg"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            )}
            {composePopover}
          </div>
        </div>
      )}

      {(effectiveNav === "chats" || effectiveNav === "meetings") && (
        <div className="px-3 pt-2.5 md:pt-0 pb-2">
          <div className="flex items-center gap-1.5">
            <div className="flex h-8 flex-1 min-w-0 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2.5 focus-within:border-accent transition">
              <Search className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
              <input
                ref={searchInputRef}
                type="text"
                value={sidebarSearch}
                onChange={(e) => setSidebarSearch(e.target.value)}
                placeholder={
                  effectiveNav === "meetings"
                    ? "Поиск встреч..."
                    : isExternalUser
                      ? "Поиск чатов"
                      : "Поиск чатов и контактов"
                }
                className="h-full w-full min-w-0 flex-1 bg-transparent text-xs text-fg placeholder:text-fg-muted outline-none"
              />
              {sidebarSearch ? (
                <button
                  type="button"
                  onClick={() => setSidebarSearch("")}
                  aria-label="Очистить поиск"
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-fg-muted hover:bg-tint-strong hover:text-fg"
                >
                  <X className="h-3 w-3" />
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="open-command-palette-btn"
                  onClick={onOpenCommandPalette}
                  title="Командная палитра (⌘K / Ctrl+K)"
                  aria-label="Открыть командную палитру"
                  className="hidden md:inline-flex shrink-0 h-5 items-center rounded border border-line bg-tint px-1.5 font-mono text-[10px] font-medium text-fg-muted transition hover:bg-tint-strong hover:text-fg cursor-pointer"
                >
                  ⌘K
                </button>
              )}
            </div>
            {effectiveNav === "chats" && (
              <button
                type="button"
                data-testid="global-search-btn"
                onClick={onOpenGlobalSearch}
                title="Поиск по всем сообщениям"
                aria-label="Поиск по всем сообщениям"
                className="hidden md:flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line-strong bg-surface-elevated text-fg-muted transition hover:bg-surface-hover hover:text-fg"
              >
                <TextSearch className="h-3.5 w-3.5" />
              </button>
            )}
            <NewFolderIconButton
              visible={effectiveNav === "chats" && hasNoFolders}
              onClick={onOpenNewFolder}
            />
          </div>
        </div>
      )}
    </>
  );
}
