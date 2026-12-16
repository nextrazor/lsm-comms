import {
  type ChatBotDTO,
  type CreateChatBotInput,
  formatBotCommandLines,
  isValidBotUsername,
  normalizeBotUsername,
  parseBotCommandLines,
  validateWebhookUrlInput,
} from "@lsm/shared/client";
import { type FormEvent, useState } from "react";
import { Button, Field, Input, Textarea } from "../ui/Primitives";
import { SwitchField } from "../ui/Switch";

/** New bots start private by default so unfinished tokens/webhooks never leak into the catalog. */
export const DEFAULT_BOT_FORM_PUBLIC = false;

/** Create/edit form for a personal bot: name, @username, /commands and an optional webhook. */
export function BotEditorForm({
  initial,
  busy,
  onCancel,
  onSubmit,
}: {
  initial: ChatBotDTO | null;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (input: CreateChatBotInput) => void;
}) {
  const [displayName, setDisplayName] = useState(initial?.displayName ?? "");
  const [username, setUsername] = useState(initial?.username ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [commandsText, setCommandsText] = useState(formatBotCommandLines(initial?.commands ?? []));
  const [webhookUrl, setWebhookUrl] = useState(initial?.webhookUrl ?? "");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [isPublic, setIsPublic] = useState(initial?.isPublic ?? DEFAULT_BOT_FORM_PUBLIC);
  const parsed = parseBotCommandLines(commandsText);
  const webhookError = validateWebhookUrlInput(webhookUrl);
  const secretError =
    webhookSecret && (webhookSecret.length < 16 || webhookSecret.length > 256)
      ? "От 16 до 256 символов"
      : null;
  const usernameError =
    !initial && username && !isValidBotUsername(normalizeBotUsername(username))
      ? "Латиница, цифры и _, от 3 символов, начинается с буквы"
      : null;
  const invalid =
    displayName.trim().length < 2 ||
    (!initial && !isValidBotUsername(normalizeBotUsername(username))) ||
    parsed.invalidLines.length > 0 ||
    Boolean(webhookError || secretError);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (invalid || busy) return;
    onSubmit({
      username: normalizeBotUsername(initial?.username ?? username),
      displayName: displayName.trim(),
      description: description.trim() || null,
      commands: parsed.commands,
      webhookUrl: webhookUrl.trim() || null,
      ...(webhookSecret ? { webhookSecret } : {}),
      isPublic,
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      data-testid="chat-bot-editor"
      className="space-y-2.5 rounded-xl border border-line bg-canvas/70 p-3"
    >
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Имя">
          <Input
            data-testid="chat-bot-name-input"
            value={displayName}
            maxLength={80}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Помощник релизов"
          />
        </Field>
        <Field label="@username" error={usernameError}>
          <Input
            data-testid="chat-bot-username-input"
            value={username}
            disabled={Boolean(initial)}
            maxLength={33}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="release_bot"
          />
        </Field>
      </div>
      <Field label="Описание">
        <Input
          value={description}
          maxLength={300}
          onChange={(e) => setDescription(e.target.value)}
        />
      </Field>
      <Field
        label="Команды (по одной в строке)"
        hint="/команда — описание"
        error={parsed.invalidLines.length ? `Не распознано: ${parsed.invalidLines[0]}` : undefined}
      >
        <Textarea
          data-testid="chat-bot-commands-input"
          rows={3}
          value={commandsText}
          onChange={(e) => setCommandsText(e.target.value)}
          placeholder={"/start — Начать\n/help — Справка"}
          className="font-mono text-xs"
        />
      </Field>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Webhook URL (необязательно)" error={webhookError}>
          <Input
            data-testid="chat-bot-webhook-input"
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.target.value)}
            placeholder="https://bots.example.com/hook"
          />
        </Field>
        <Field label="Секрет webhook" error={secretError}>
          <Input
            type="password"
            autoComplete="new-password"
            value={webhookSecret}
            onChange={(e) => setWebhookSecret(e.target.value)}
            placeholder={initial?.hasWebhook ? "Оставьте пустым, чтобы не менять" : "16+ символов"}
          />
        </Field>
      </div>
      <SwitchField
        testId="chat-bot-public-toggle"
        checked={isPublic}
        onChange={setIsPublic}
        label="Публичный бот"
        description="Доступен всем сотрудникам в каталоге ботов"
      />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
          Отмена
        </Button>
        <Button
          type="submit"
          variant="fill"
          size="sm"
          data-testid="chat-bot-save-btn"
          loading={busy}
          disabled={invalid}
        >
          {initial ? "Сохранить" : "Создать бота"}
        </Button>
      </div>
    </form>
  );
}
