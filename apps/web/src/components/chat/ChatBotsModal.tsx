import {
  type ChatBotDTO,
  type ConversationBotDTO,
  type ConversationSummaryDTO,
  isBuiltInBotUsername,
} from "@lsm/shared/client";
import { Bot, KeyRound, MessageCircle, Pencil, Plug, Power, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../api";
import { InlineConfirm } from "../ui/InlineConfirm";
import { Button, Modal } from "../ui/Primitives";
import { BotAvatar, ChatBotConnectedCard } from "./ChatBotConnectedCard";
import { BotEditorForm } from "./ChatBotEditorForm";
import { ChatBotSecretsBanner, type RevealedBotSecrets } from "./ChatBotSecretsBanner";

export interface ChatBotsModalProps {
  open: boolean;
  onClose: () => void;
  token: string;
  conversation: ConversationSummaryDTO;
  canManage: boolean;
  onOpenConversation: (conversation: ConversationSummaryDTO) => void;
}

type Tab = "chat" | "mine";
const errText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);
const ROW = "flex items-center gap-2.5 rounded-xl border border-line bg-canvas p-2.5";
const TAB_ACTIVE = "bg-accent/15 text-accent ring-1 ring-accent/40 shadow-sm";

/** Telegram-style bots: connect/disconnect per chat, privacy mode, and personal bot CRUD. */
export function ChatBotsModal({
  open,
  onClose,
  token,
  conversation: conv,
  canManage,
  onOpenConversation,
}: ChatBotsModalProps) {
  const [tab, setTab] = useState<Tab>("chat");
  const [connected, setConnected] = useState<ConversationBotDTO[]>([]);
  const [catalog, setCatalog] = useState<ChatBotDTO[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ChatBotDTO | "new" | null>(null);
  const [revealed, setRevealed] = useState<RevealedBotSecrets | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const [c, all] = await Promise.all([
        api.listConversationBots(token, conv.id),
        api.listChatBots(token),
      ]);
      setConnected(c.bots);
      setCatalog(all.bots);
    } catch (err) {
      setError(errText(err, "Не удалось загрузить ботов"));
    }
  }, [conv.id, token]);
  useEffect(() => {
    if (open) void reload();
  }, [open, reload]);

  const run = async (key: string, fn: () => Promise<void>, fallback: string) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errText(err, fallback));
    } finally {
      setBusy(null);
    }
  };
  const connectedIds = useMemo(() => new Set(connected.map((b) => b.botId)), [connected]);
  const catalogById = useMemo(() => new Map(catalog.map((b) => [b.id, b])), [catalog]);
  const available = catalog.filter((b) => (b.isEnabled || b.canManage) && !connectedIds.has(b.id));
  const mine = catalog.filter(
    (b) => b.canManage && b.kind !== "builtin_ai" && !isBuiltInBotUsername(b.username),
  );
  const enableBot = (botId: string) =>
    void run(
      `enable:${botId}`,
      async () => {
        const res = await api.updateChatBot(token, botId, { isEnabled: true });
        setCatalog((p) => p.map((x) => (x.id === botId ? res.bot : x)));
        setConnected((p) =>
          p.map((x) => (x.botId === botId ? { ...x, isEnabled: res.bot.isEnabled } : x)),
        );
      },
      "Не удалось включить бота",
    );
  const openDm = (botId: string) =>
    void run(
      `dm:${botId}`,
      async () => {
        const res = await api.openBotDm(token, botId);
        onClose();
        onOpenConversation(res.conversation);
      },
      "Не удалось открыть чат с ботом",
    );
  const dmButton = (botId: string) => (
    <Button
      variant="ghost"
      size="xs"
      loading={busy === `dm:${botId}`}
      icon={<MessageCircle className="h-3.5 w-3.5" />}
      onClick={() => openDm(botId)}
    >
      Написать боту
    </Button>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      dirty={editing !== null}
      size="lg"
      testId="chat-bots-modal"
      title="Боты"
      subtitle={conv.title}
      icon={<Bot className="h-4 w-4" />}
      bodyClassName="lsm-scroll space-y-3 overflow-y-auto p-4 text-xs"
    >
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-tint p-1" role="tablist">
        {(
          [
            ["chat", "В этом чате"],
            ["mine", "Мои боты"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            data-testid={`chat-bots-tab-${id}`}
            onClick={() => setTab(id)}
            className={`rounded-md px-2 py-1.5 font-medium transition ${tab === id ? TAB_ACTIVE : "text-fg-muted hover:text-fg"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {error && (
        <div className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-danger">
          {error}
        </div>
      )}

      {tab === "chat" ? (
        <>
          <section className="space-y-2">
            <div className="font-semibold text-fg">Подключены ({connected.length})</div>
            {connected.length === 0 && <p className="text-fg-muted">В этом чате пока нет ботов.</p>}
            {connected.map((b) => {
              const cat = catalogById.get(b.botId);
              const mergedBot =
                cat && b.isEnabled === undefined ? { ...b, isEnabled: cat.isEnabled } : b;
              return (
                <ChatBotConnectedCard
                  key={b.id}
                  bot={mergedBot}
                  canManage={canManage}
                  canEnableBot={Boolean(cat?.canManage)}
                  busy={busy === b.id}
                  enabling={busy === `enable:${b.botId}`}
                  detaching={busy === `detach:${b.botId}`}
                  dmButton={dmButton(b.botId)}
                  onEnableBot={() => enableBot(b.botId)}
                  onPrivacyChange={(receiveAllMessages) =>
                    void run(
                      b.id,
                      async () => {
                        const res = await api.updateConversationBot(token, conv.id, b.botId, {
                          receiveAllMessages,
                        });
                        setConnected((p) => p.map((x) => (x.id === b.id ? res.bot : x)));
                      },
                      "Не удалось изменить режим приватности",
                    )
                  }
                  onCanPostChange={(canPost) =>
                    void run(
                      b.id,
                      async () => {
                        const res = await api.updateConversationBot(token, conv.id, b.botId, {
                          canPost,
                        });
                        setConnected((p) => p.map((x) => (x.id === b.id ? res.bot : x)));
                      },
                      "Не удалось изменить права отправки",
                    )
                  }
                  onDetach={() =>
                    void run(
                      `detach:${b.botId}`,
                      async () => {
                        await api.detachBotFromConversation(token, conv.id, b.botId);
                        setConnected((p) => p.filter((x) => x.botId !== b.botId));
                      },
                      "Не удалось отключить бота",
                    )
                  }
                />
              );
            })}
          </section>
          <section className="space-y-2">
            <div className="font-semibold text-fg">Каталог ботов</div>
            {available.length === 0 && <p className="text-fg-muted">Нет доступных ботов.</p>}
            {available.map((b) => (
              <div
                key={b.id}
                data-testid="chat-bot-catalog-row"
                className="space-y-1.5 rounded-xl border border-line bg-canvas p-3"
              >
                <div className="flex items-center gap-2.5">
                  <BotAvatar kind={b.kind} username={b.username} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-medium text-fg">{b.displayName}</span>
                      {!b.isEnabled && (
                        <span
                          data-testid="chat-bot-paused-badge"
                          className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-px text-[11px] font-medium text-amber-700 dark:text-amber-300"
                        >
                          Приостановлен
                        </span>
                      )}
                    </div>
                    <div className="truncate text-xs text-fg-muted">@{b.username}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {!b.isEnabled && b.canManage && (
                      <Button
                        variant="soft"
                        size="xs"
                        data-testid="chat-bot-enable-btn"
                        loading={busy === `enable:${b.id}`}
                        icon={<Power className="h-3.5 w-3.5" />}
                        onClick={() => enableBot(b.id)}
                      >
                        Включить
                      </Button>
                    )}
                    <button
                      type="button"
                      data-testid="chat-bot-dm-btn"
                      disabled={busy === `dm:${b.id}`}
                      onClick={() => openDm(b.id)}
                      title="Написать боту"
                      aria-label="Написать боту"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-fg-muted transition hover:bg-tint-strong hover:text-fg disabled:opacity-40"
                    >
                      <MessageCircle className="h-4 w-4" />
                    </button>
                    {canManage && (
                      <Button
                        variant="soft"
                        size="xs"
                        data-testid="chat-bot-attach-btn"
                        loading={busy === `attach:${b.id}`}
                        disabled={!b.isEnabled}
                        icon={<Plug className="h-3.5 w-3.5" />}
                        className="!rounded-full"
                        onClick={() =>
                          void run(
                            `attach:${b.id}`,
                            async () => {
                              const res = await api.attachBotToConversation(token, conv.id, {
                                botId: b.id,
                                receiveAllMessages: false,
                              });
                              setConnected(res.bots);
                            },
                            "Не удалось подключить бота",
                          )
                        }
                      >
                        Подключить
                      </Button>
                    )}
                  </div>
                </div>
                {b.description && (
                  <p className="text-xs leading-relaxed text-fg-secondary break-words">
                    {b.description}
                  </p>
                )}
              </div>
            ))}
          </section>
        </>
      ) : (
        <section className="space-y-2">
          {revealed && <ChatBotSecretsBanner secrets={revealed} onError={setError} />}
          {editing ? (
            <BotEditorForm
              key={editing === "new" ? "new" : editing.id}
              initial={editing === "new" ? null : editing}
              busy={busy === "save"}
              onCancel={() => setEditing(null)}
              onSubmit={(input) =>
                void run(
                  "save",
                  async () => {
                    if (editing === "new") {
                      const res = await api.createChatBot(token, input);
                      setCatalog((p) => [...p, res.bot]);
                      setRevealed({
                        botName: `@${res.bot.username}`,
                        apiToken: res.apiToken,
                        webhookSecret: res.webhookSecret,
                      });
                    } else {
                      const { username: _ignored, ...patch } = input;
                      const res = await api.updateChatBot(token, editing.id, patch);
                      setCatalog((p) => p.map((b) => (b.id === res.bot.id ? res.bot : b)));
                      if (res.webhookSecret) {
                        setRevealed({
                          botName: `@${res.bot.username}`,
                          webhookSecret: res.webhookSecret,
                        });
                      }
                    }
                    setEditing(null);
                  },
                  "Не удалось сохранить бота",
                )
              }
            />
          ) : (
            <Button
              variant="fill"
              size="sm"
              data-testid="chat-bot-new-btn"
              icon={<Bot className="h-3.5 w-3.5" />}
              onClick={() => setEditing("new")}
            >
              Создать бота
            </Button>
          )}
          {mine.length === 0 && !editing && (
            <p className="text-fg-muted">
              Создайте бота с /командами и webhook — он сможет отвечать в чатах через Bot API.
            </p>
          )}
          {mine.map((b) => {
            const lockedBuiltIn = isBuiltInBotUsername(b.username);
            return (
              <div key={b.id} data-testid="chat-bot-mine-row" className={`${ROW} flex-wrap`}>
                <BotAvatar kind={b.kind} username={b.username} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate font-medium text-fg">{b.displayName}</span>
                    {!b.isEnabled && (
                      <span
                        data-testid="chat-bot-paused-badge"
                        className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-px text-[11px] font-medium text-amber-700 dark:text-amber-300"
                      >
                        Приостановлен
                      </span>
                    )}
                  </div>
                  <div className="truncate text-xs text-fg-muted">
                    @{b.username} · {b.hasWebhook ? "webhook" : "Bot API"}
                    {b.tokenPrefix ? ` · ${b.tokenPrefix}…` : ""}
                  </div>
                </div>
                {!b.isEnabled && b.canManage && (
                  <Button
                    variant="soft"
                    size="xs"
                    data-testid="chat-bot-enable-btn"
                    loading={busy === `enable:${b.id}`}
                    icon={<Power className="h-3.5 w-3.5" />}
                    onClick={() => enableBot(b.id)}
                  >
                    Включить
                  </Button>
                )}
                {!lockedBuiltIn && (
                  <>
                    <Button
                      variant="ghost"
                      size="xs"
                      icon={<Pencil className="h-3.5 w-3.5" />}
                      onClick={() => setEditing(b)}
                    >
                      Изменить
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      data-testid="chat-bot-rotate-btn"
                      loading={busy === `rotate:${b.id}`}
                      icon={<RefreshCw className="h-3.5 w-3.5" />}
                      onClick={() =>
                        void run(
                          `rotate:${b.id}`,
                          async () => {
                            const res = await api.rotateChatBotToken(token, b.id);
                            setCatalog((p) => p.map((x) => (x.id === b.id ? res.bot : x)));
                            setRevealed({
                              botName: `@${res.bot.username}`,
                              apiToken: res.apiToken,
                            });
                          },
                          "Не удалось перевыпустить токен",
                        )
                      }
                    >
                      Перевыпустить токен
                    </Button>
                    {b.hasWebhook && (
                      <Button
                        variant="ghost"
                        size="xs"
                        data-testid="chat-bot-rotate-secret-btn"
                        loading={busy === `secret:${b.id}`}
                        icon={<KeyRound className="h-3.5 w-3.5" />}
                        onClick={() =>
                          void run(
                            `secret:${b.id}`,
                            async () => {
                              const res = await api.rotateChatBotWebhookSecret(token, b.id);
                              setCatalog((p) => p.map((x) => (x.id === b.id ? res.bot : x)));
                              setRevealed({
                                botName: `@${res.bot.username}`,
                                webhookSecret: res.webhookSecret,
                              });
                            },
                            "Не удалось сбросить секрет webhook",
                          )
                        }
                      >
                        Сбросить секрет
                      </Button>
                    )}
                    {confirmDeleteId === b.id ? (
                      <InlineConfirm
                        testId="chat-bot-delete-confirm"
                        prompt="Удалить?"
                        confirmLabel="Удалить"
                        busy={busy === `delete:${b.id}`}
                        onCancel={() => setConfirmDeleteId(null)}
                        onConfirm={() =>
                          void run(
                            `delete:${b.id}`,
                            async () => {
                              await api.deleteChatBot(token, b.id);
                              setCatalog((p) => p.filter((x) => x.id !== b.id));
                              setConnected((p) => p.filter((x) => x.botId !== b.id));
                              setConfirmDeleteId(null);
                            },
                            "Не удалось удалить бота",
                          )
                        }
                      />
                    ) : (
                      <Button
                        variant="ghostDanger"
                        size="xs"
                        data-testid="chat-bot-delete-btn"
                        icon={<Trash2 className="h-3.5 w-3.5" />}
                        onClick={() => setConfirmDeleteId(b.id)}
                      >
                        Удалить
                      </Button>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </section>
      )}
    </Modal>
  );
}
