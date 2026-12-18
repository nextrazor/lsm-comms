import {
  type ConversationTopicDTO,
  canEditTopic,
  formatTopicsCountLabel,
  isTopicMuted,
  TOPIC_COLOR_PRESETS,
  TOPIC_ICON_PRESETS,
  type TopicPermissions,
} from "@lsm/shared/client";
import {
  ArrowLeft,
  Bell,
  BellOff,
  Lock,
  LockOpen,
  MessagesSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import { api } from "../../api";
import { formatTopicPreview } from "../../lib/chatTelegramCopy";
import { formatConversationTime } from "../../lib/uiHelpers";
import {
  ContextMenuItem,
  type ContextMenuPoint,
  ContextMenuSeparator,
  ContextMenuSurface,
} from "../ui/ContextMenuSurface";
import { Button, Field, Input, Modal } from "../ui/Primitives";
import { SidebarResizeHandle, useResizableSidebar } from "../ui/SidebarResizeHandle";
import {
  NAV_RAIL_COLLAPSED_WIDTH,
  RESIZABLE_SIDEBARS,
  SIDEBAR_MIN_MAIN_WIDTH,
} from "../ui/sidebarWidth";

export interface GroupTopicsPaneProps {
  variant: "pane" | "screen";
  token: string;
  conversationId: string;
  conversationMuted?: boolean;
  title: string;
  topics: ConversationTopicDTO[];
  loading: boolean;
  /** Load failure: shown with a retry button (the chat feed falls back to the whole history). */
  error?: string | null;
  onRetry?: () => void;
  activeTopicId: string | null;
  /** Shared matrix: canManage deletes, canModerate pins/closes, canCreate (+author) edits own. */
  perms: TopicPermissions;
  currentUserId?: string;
  onSelectTopic: (topic: ConversationTopicDTO) => void;
  onTopicUpserted: (topic: ConversationTopicDTO) => void;
  onTopicRemoved: (topicId: string) => void;
  onToggleTopicMute?: (topic: ConversationTopicDTO) => Promise<void>;
  /** Desktop pane collapse. */
  onClose?: () => void;
  /** Mobile "Все темы" screen back to the chats list. */
  onBack?: () => void;
}

type EditorState = { mode: "create" } | { mode: "edit"; topic: ConversationTopicDTO };

/**
 * Telegram forum topics: General pinned on top, unread badges, moderator actions. The mobile
 * "screen" variant overlays the chat section, whose edge swipe already returns to the chats list.
 */
export function GroupTopicsPane(p: GroupTopicsPaneProps) {
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [menu, setMenu] = useState<{ topic: ConversationTopicDTO; point: ContextMenuPoint } | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<ConversationTopicDTO | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isScreen = p.variant === "screen";
  const paneResize = useResizableSidebar({
    config: RESIZABLE_SIDEBARS.topics,
    enabled: !isScreen,
    reservedWidth: NAV_RAIL_COLLAPSED_WIDTH + 72 + SIDEBAR_MIN_MAIN_WIDTH,
  });
  const { perms } = p;
  const canEdit = (t: ConversationTopicDTO) => canEditTopic(t, perms, p.currentUserId);
  const hasMenu = (t: ConversationTopicDTO) =>
    Boolean(p.onToggleTopicMute) || perms.canModerate || canEdit(t);

  const run = async (fn: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : fallback);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const patchTopic = (
    topic: ConversationTopicDTO,
    body: { isPinned?: boolean; isClosed?: boolean },
  ) =>
    void run(async () => {
      const res = await api.updateTopic(p.token, p.conversationId, topic.id, body);
      p.onTopicUpserted(res.topic);
    }, "Не удалось обновить тему");

  return (
    <div
      data-testid={isScreen ? "group-topics-screen" : "group-topics-pane"}
      style={paneResize.active ? { width: `${paneResize.width}px` } : undefined}
      className={
        isScreen
          ? "absolute inset-0 z-30 flex flex-col bg-canvas"
          : `relative flex shrink-0 flex-col border-r border-line bg-surface ${paneResize.active ? "" : "w-[260px]"}`
      }
    >
      <div className="flex h-[54px] shrink-0 items-center gap-2 border-b border-line px-2 sm:px-3">
        {isScreen && p.onBack && (
          <button
            type="button"
            data-testid="group-topics-back-btn"
            onClick={p.onBack}
            aria-label="Назад к списку чатов"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-fg-secondary hover:bg-tint-strong hover:text-fg"
          >
            <ArrowLeft className="h-4.5 w-4.5" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-fg">
            {isScreen ? p.title : "Темы"}
          </div>
          <div className="truncate text-xs text-fg-muted">
            {isScreen ? "Все темы" : formatTopicsCountLabel(p.topics.length)}
          </div>
        </div>
        {perms.canCreate && (
          <button
            type="button"
            data-testid="group-topics-new-btn"
            onClick={() => setEditor({ mode: "create" })}
            title="Новая тема"
            aria-label="Новая тема"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-accent hover:bg-accent-soft"
          >
            <Plus className="h-4.5 w-4.5" />
          </button>
        )}
        {!isScreen && p.onClose && (
          <button
            type="button"
            data-testid="group-topics-close-btn"
            onClick={p.onClose}
            title="Скрыть темы"
            aria-label="Скрыть темы"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-fg-muted hover:bg-tint-strong hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      {error && (
        <div className="border-b border-rose-500/25 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-400">
          {error}
        </div>
      )}
      <ul className="lsm-scroll min-h-0 flex-1 overflow-y-auto py-1" aria-label="Темы группы">
        {p.error && !p.loading && (
          <li
            data-testid="group-topics-error"
            className="mx-2 my-2 flex items-center gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-500 dark:text-rose-300"
          >
            <span className="min-w-0 flex-1">{p.error}</span>
            {p.onRetry && (
              <button
                type="button"
                data-testid="group-topics-retry-btn"
                onClick={p.onRetry}
                className="shrink-0 rounded-full border border-rose-500/40 px-2.5 py-1 font-semibold hover:bg-rose-500/10"
              >
                Повторить
              </button>
            )}
          </li>
        )}
        {p.loading && p.topics.length === 0 && (
          <li className="px-4 py-6 text-center text-xs text-fg-muted">Загрузка тем…</li>
        )}
        {!p.loading && !p.error && p.topics.length === 0 && (
          <li className="px-4 py-6 text-center text-xs text-fg-muted">Тем пока нет</li>
        )}
        {p.topics.map((t) => (
          <TopicRow
            key={t.id}
            topic={t}
            active={t.id === p.activeTopicId}
            conversationMuted={Boolean(p.conversationMuted)}
            hasMenu={hasMenu(t)}
            onSelect={() => p.onSelectTopic(t)}
            onOpenMenu={(point) => setMenu({ topic: t, point })}
          />
        ))}
      </ul>
      {isScreen && perms.canCreate && (
        <div className="shrink-0 border-t border-line p-3">
          <Button
            variant="primary"
            size="md"
            className="w-full"
            icon={<Plus className="h-4 w-4" />}
            onClick={() => setEditor({ mode: "create" })}
          >
            Новая тема
          </Button>
        </div>
      )}
      {menu && (
        <ContextMenuSurface
          point={menu.point}
          onClose={() => setMenu(null)}
          ariaLabel={`Действия с темой ${menu.topic.title}`}
          testId={`topic-menu-${menu.topic.id}`}
          className="w-[220px] p-1"
        >
          {p.onToggleTopicMute && (
            <ContextMenuItem
              icon={
                isTopicMuted(menu.topic) ? (
                  <Bell className="h-4 w-4" />
                ) : (
                  <BellOff className="h-4 w-4" />
                )
              }
              label={isTopicMuted(menu.topic) ? "Включить уведомления" : "Без звука"}
              testId="topic-menu-mute"
              onSelect={() => {
                const target = menu.topic;
                setMenu(null);
                void run(
                  () => p.onToggleTopicMute!(target),
                  "Не удалось обновить настройки уведомлений",
                );
              }}
            />
          )}
          {canEdit(menu.topic) && (
            <ContextMenuItem
              icon={<Pencil className="h-4 w-4" />}
              label="Изменить"
              testId="topic-menu-edit"
              onSelect={() => {
                setEditor({ mode: "edit", topic: menu.topic });
                setMenu(null);
              }}
            />
          )}
          {perms.canModerate && !menu.topic.isGeneral && (
            <ContextMenuItem
              icon={
                menu.topic.isPinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />
              }
              label={menu.topic.isPinned ? "Открепить" : "Закрепить"}
              testId="topic-menu-pin"
              onSelect={() => {
                patchTopic(menu.topic, { isPinned: !menu.topic.isPinned });
                setMenu(null);
              }}
            />
          )}
          {perms.canModerate && (
            <ContextMenuItem
              icon={
                menu.topic.isClosed ? (
                  <LockOpen className="h-4 w-4" />
                ) : (
                  <Lock className="h-4 w-4" />
                )
              }
              label={menu.topic.isClosed ? "Открыть тему" : "Закрыть тему"}
              testId="topic-menu-close"
              onSelect={() => {
                patchTopic(menu.topic, { isClosed: !menu.topic.isClosed });
                setMenu(null);
              }}
            />
          )}
          {!menu.topic.isGeneral && perms.canManage && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                icon={<Trash2 className="h-4 w-4" />}
                label="Удалить тему"
                danger
                testId="topic-menu-delete"
                onSelect={() => {
                  setDeleteTarget(menu.topic);
                  setMenu(null);
                }}
              />
            </>
          )}
        </ContextMenuSurface>
      )}
      {editor && (
        <TopicEditorModal
          editor={editor}
          busy={busy}
          error={error}
          onClose={() => {
            setEditor(null);
            setError(null);
          }}
          onSubmit={async (body) => {
            const ok = await run(async () => {
              const res =
                editor.mode === "create"
                  ? await api.createTopic(p.token, p.conversationId, body)
                  : await api.updateTopic(p.token, p.conversationId, editor.topic.id, body);
              p.onTopicUpserted(res.topic);
              if (editor.mode === "create") p.onSelectTopic(res.topic);
            }, "Не удалось сохранить тему");
            if (ok) setEditor(null);
          }}
        />
      )}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!busy) setDeleteTarget(null);
        }}
        size="sm"
        testId="topic-delete-dialog"
        title="Удалить тему?"
        icon={<Trash2 className="h-4 w-4 text-rose-400" />}
        bodyClassName="space-y-4 p-4"
      >
        <p className="text-xs text-fg-secondary">
          Тема «{deleteTarget?.title}» и все её сообщения будут удалены для всех участников.
        </p>
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => setDeleteTarget(null)}
          >
            Отмена
          </Button>
          <Button
            variant="danger"
            size="sm"
            loading={busy}
            data-testid="topic-delete-confirm-btn"
            onClick={async () => {
              const target = deleteTarget;
              if (!target) return;
              const ok = await run(async () => {
                await api.deleteTopic(p.token, p.conversationId, target.id);
                p.onTopicRemoved(target.id);
              }, "Не удалось удалить тему");
              if (ok) setDeleteTarget(null);
            }}
          >
            Удалить
          </Button>
        </div>
      </Modal>
      {!isScreen && <SidebarResizeHandle {...paneResize} />}
    </div>
  );
}

function TopicRow({
  topic: t,
  active,
  conversationMuted,
  hasMenu,
  onSelect,
  onOpenMenu,
}: {
  topic: ConversationTopicDTO;
  active: boolean;
  conversationMuted: boolean;
  hasMenu: boolean;
  onSelect: () => void;
  onOpenMenu: (point: ContextMenuPoint) => void;
}) {
  const preview = formatTopicPreview(t.lastMessage);
  const muted = isTopicMuted(t);
  const badgeMuted = muted || conversationMuted;
  return (
    <li
      className={`group relative mx-1 flex items-center rounded-xl transition-colors ${active ? "bg-accent-soft" : "hover:bg-tint"}`}
      onContextMenu={(e) => {
        if (!hasMenu) return;
        e.preventDefault();
        onOpenMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <button
        type="button"
        data-testid={`topic-row-${t.id}`}
        aria-current={active ? "true" : undefined}
        onClick={onSelect}
        className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left"
      >
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base"
          style={{ backgroundColor: `${t.iconColor}26`, color: t.iconColor }}
          aria-hidden="true"
        >
          {t.isGeneral ? <MessagesSquare className="h-4.5 w-4.5" /> : t.iconEmoji}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1">
            <span
              className={`truncate text-[13px] font-semibold ${active ? "text-accent" : "text-fg"}`}
            >
              {t.title}
            </span>
            {t.isClosed && (
              <Lock
                data-testid={`topic-closed-${t.id}`}
                className="h-3 w-3 shrink-0 text-fg-muted"
              />
            )}
            {muted && (
              <BellOff
                data-testid={`topic-muted-${t.id}`}
                aria-label="Уведомления темы отключены"
                className="h-3 w-3 shrink-0 text-fg-muted"
              />
            )}
            {t.isPinned && !t.isGeneral && <Pin className="h-3 w-3 shrink-0 text-fg-muted" />}
            <span className="ml-auto shrink-0 text-xs text-fg-dim">
              {t.lastMessageAt ? formatConversationTime(t.lastMessageAt) : ""}
            </span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate text-xs text-fg-muted">{preview}</span>
            {t.unreadCount > 0 && (
              <span
                data-testid={`topic-unread-${t.id}`}
                className={`min-w-[18px] shrink-0 rounded-full px-1.5 text-center text-[11px] font-semibold leading-[18px] text-white ${badgeMuted ? "bg-slate-600/80" : "bg-accent"}`}
              >
                {t.unreadCount > 99 ? "99+" : t.unreadCount}
              </span>
            )}
          </span>
        </span>
      </button>
      {hasMenu && (
        <div className="flex shrink-0 items-center overflow-hidden transition-[width,opacity] duration-150 sm:w-0 sm:opacity-0 sm:group-hover:w-8 sm:group-hover:opacity-100 sm:group-focus-within:w-8 sm:group-focus-within:opacity-100">
          <button
            type="button"
            data-testid={`topic-more-${t.id}`}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              onOpenMenu({ x: r.left, y: r.bottom + 4 });
            }}
            aria-label={`Действия с темой ${t.title}`}
            className="mr-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-fg-muted transition hover:bg-tint-strong hover:text-fg"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </div>
      )}
    </li>
  );
}

function TopicEditorModal({
  editor,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  editor: EditorState;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (body: { title: string; iconEmoji: string; iconColor: string }) => Promise<void>;
}) {
  const initial = editor.mode === "edit" ? editor.topic : null;
  const initTitle = initial?.title ?? "";
  const initEmoji = initial?.iconEmoji ?? TOPIC_ICON_PRESETS[0];
  const initColor = initial?.iconColor ?? TOPIC_COLOR_PRESETS[0];
  const [title, setTitle] = useState(initTitle);
  const [iconEmoji, setIconEmoji] = useState<string>(initEmoji);
  const [iconColor, setIconColor] = useState<string>(initColor);
  const isDirty = title !== initTitle || iconEmoji !== initEmoji || iconColor !== initColor;
  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const clean = title.trim();
    if (clean) void onSubmit({ title: clean, iconEmoji, iconColor });
  };
  return (
    <Modal
      open
      onClose={onClose}
      dirty={isDirty}
      disabled={busy}
      size="sm"
      testId="topic-editor-modal"
      title={editor.mode === "create" ? "Новая тема" : "Изменить тему"}
      icon={<MessagesSquare className="h-4 w-4" />}
      bodyClassName="p-4"
      footer={({ requestClose }) => (
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={requestClose} disabled={busy}>
            Отмена
          </Button>
          <Button
            type="submit"
            form="topic-editor-form"
            variant="primary"
            data-testid="topic-editor-submit"
            loading={busy}
            disabled={!title.trim()}
          >
            {editor.mode === "create" ? "Создать тему" : "Сохранить"}
          </Button>
        </div>
      )}
    >
      <form id="topic-editor-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-center gap-3">
          <span
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-2xl"
            style={{ backgroundColor: `${iconColor}26`, color: iconColor }}
            aria-hidden="true"
          >
            {iconEmoji}
          </span>
          <Field label="Название темы" className="min-w-0 flex-1">
            <Input
              data-testid="topic-title-input"
              value={title}
              maxLength={80}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Например, Релизы"
            />
          </Field>
        </div>
        <Field label="Иконка">
          <div className="flex flex-wrap gap-1.5">
            {TOPIC_ICON_PRESETS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                aria-pressed={iconEmoji === emoji}
                onClick={() => setIconEmoji(emoji)}
                className={`flex h-9 w-9 items-center justify-center rounded-lg text-lg transition ${iconEmoji === emoji ? "bg-accent-soft ring-2 ring-accent" : "bg-tint hover:bg-tint-strong"}`}
              >
                {emoji}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Цвет">
          <div className="flex flex-wrap gap-2">
            {TOPIC_COLOR_PRESETS.map((color) => (
              <button
                key={color}
                type="button"
                aria-label={`Цвет ${color}`}
                aria-pressed={iconColor === color}
                onClick={() => setIconColor(color)}
                className={`h-7 w-7 rounded-full transition ${iconColor === color ? "ring-2 ring-fg ring-offset-2 ring-offset-surface" : "hover:scale-110"}`}
                style={{ backgroundColor: color }}
              />
            ))}
          </div>
        </Field>
        {error && <p className="text-xs text-rose-400">{error}</p>}
      </form>
    </Modal>
  );
}
