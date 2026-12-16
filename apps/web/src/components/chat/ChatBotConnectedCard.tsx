import { type ConversationBotDTO, formatCommandsCountLabel } from "@lsm/shared/client";
import { Bot, Power, Sparkles, Unplug } from "lucide-react";
import { type ReactNode, useState } from "react";
import { botAvatarStyle } from "../../lib/botAvatarTint";
import { botPrivacyHint } from "../../lib/chatTelegramCopy";
import { InlineConfirm } from "../ui/InlineConfirm";
import { Button } from "../ui/Primitives";
import { SwitchField } from "../ui/Switch";

export function BotAvatar({
  kind,
  username,
}: {
  kind: ConversationBotDTO["kind"];
  username: string;
}) {
  return (
    <span
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
      style={botAvatarStyle(username)}
    >
      {kind === "builtin_ai" ? <Sparkles className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
    </span>
  );
}

export interface ChatBotConnectedCardProps {
  bot: ConversationBotDTO;
  canManage: boolean;
  /** Owner/platform-admin of the bot can re-enable it when paused. */
  canEnableBot?: boolean;
  busy: boolean;
  enabling?: boolean;
  detaching: boolean;
  dmButton: ReactNode;
  onPrivacyChange: (receiveAllMessages: boolean) => void;
  onCanPostChange: (canPost: boolean) => void;
  onEnableBot?: () => void;
  onDetach: () => void;
}

/** Row 1: avatar · name · `@username · N команд` · actions. Row 2: privacy & post switches. */
export function ChatBotConnectedCard({
  bot: b,
  canManage,
  canEnableBot = false,
  busy,
  enabling = false,
  detaching,
  dmButton,
  onPrivacyChange,
  onCanPostChange,
  onEnableBot,
  onDetach,
}: ChatBotConnectedCardProps) {
  const [confirmDetach, setConfirmDetach] = useState(false);
  const privacyOn = !b.receiveAllMessages;
  const isPaused = b.isEnabled === false;
  return (
    <div
      data-testid="chat-bot-connected-row"
      className="space-y-2.5 rounded-xl border border-line bg-canvas p-3"
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <BotAvatar kind={b.kind} username={b.username} />
        <div className="min-w-[10rem] flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="break-words font-medium text-fg">{b.displayName}</span>
            {isPaused && (
              <span
                data-testid="chat-bot-paused-badge"
                className="rounded-full bg-amber-500/15 px-1.5 py-px text-[11px] font-medium text-amber-700 dark:text-amber-300"
              >
                Приостановлен
              </span>
            )}
          </div>
          <div className="flex min-w-0 flex-nowrap items-center gap-1 text-xs text-fg-muted">
            <span className="truncate">@{b.username}</span>
            <span className="shrink-0 whitespace-nowrap">
              · {formatCommandsCountLabel(b.commands.length)}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {isPaused && canEnableBot && onEnableBot && (
            <Button
              variant="soft"
              size="xs"
              data-testid="chat-bot-enable-btn"
              loading={enabling}
              icon={<Power className="h-3.5 w-3.5" />}
              onClick={onEnableBot}
            >
              Включить
            </Button>
          )}
          {dmButton}
          {canManage &&
            (confirmDetach ? (
              <InlineConfirm
                testId="chat-bot-detach-confirm"
                prompt="Отключить?"
                confirmLabel="Отключить"
                busy={detaching}
                onConfirm={onDetach}
                onCancel={() => setConfirmDetach(false)}
              />
            ) : (
              <Button
                variant="ghostDanger"
                size="xs"
                data-testid="chat-bot-detach-btn"
                icon={<Unplug className="h-3.5 w-3.5" />}
                onClick={() => setConfirmDetach(true)}
              >
                Отключить
              </Button>
            ))}
        </div>
      </div>
      {canManage ? (
        <div className="space-y-2 border-t border-line pt-2.5">
          <SwitchField
            testId="chat-bot-privacy-toggle"
            checked={privacyOn}
            disabled={busy}
            onChange={(nextPrivacy) => onPrivacyChange(!nextPrivacy)}
            label="Режим приватности"
            description={
              <span data-testid="chat-bot-privacy-hint">{botPrivacyHint(privacyOn)}</span>
            }
          />
          <SwitchField
            testId="chat-bot-can-post-toggle"
            checked={b.canPost}
            disabled={busy}
            onChange={onCanPostChange}
            label="Может писать в чат"
            description="Разрешает боту отправлять сообщения и отвечать на /команды"
          />
        </div>
      ) : (
        <p
          data-testid="chat-bot-privacy-hint"
          className="border-t border-line pt-2 text-xs text-fg-muted"
        >
          {privacyOn ? "Режим приватности: " : ""}
          {botPrivacyHint(privacyOn)}
          {!b.canPost ? " · Отправка сообщений ограничена" : ""}
        </p>
      )}
    </div>
  );
}
