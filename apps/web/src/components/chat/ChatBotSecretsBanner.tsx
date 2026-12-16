import { Check, Copy, KeyRound } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/Primitives";

/** One-time secrets returned by create / update / rotate bot endpoints (never re-fetchable). */
export interface RevealedBotSecrets {
  botName: string;
  apiToken?: string | null;
  webhookSecret?: string | null;
}

function SecretRow({
  label,
  value,
  testId,
  onError,
}: {
  label: string;
  value: string;
  testId: string;
  onError: (msg: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium text-fg-secondary">{label}</div>
      <div className="flex items-center gap-2">
        <code
          data-testid={testId}
          className="min-w-0 flex-1 truncate rounded-lg bg-canvas px-2 py-1.5 font-mono text-xs text-fg"
        >
          {value}
        </code>
        <Button
          size="xs"
          data-testid={`${testId}-copy`}
          icon={copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          onClick={() =>
            void navigator.clipboard.writeText(value).then(
              () => setCopied(true),
              (err: unknown) => {
                console.warn("[bots] clipboard write failed", err);
                onError(`Не удалось скопировать: ${label.toLowerCase()}`);
              },
            )
          }
        >
          {copied ? "Скопировано" : "Копировать"}
        </Button>
      </div>
    </div>
  );
}

/** Amber banner with the bot's freshly issued API token and/or webhook signing secret. */
export function ChatBotSecretsBanner({
  secrets,
  onError,
}: {
  secrets: RevealedBotSecrets;
  onError: (msg: string) => void;
}) {
  return (
    <div
      data-testid="chat-bot-token-banner"
      className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3"
    >
      <div className="flex items-center gap-1.5 font-semibold text-amber-600 dark:text-amber-300">
        <KeyRound className="h-3.5 w-3.5" /> Секреты бота {secrets.botName}
      </div>
      <p className="text-xs text-fg-muted">
        Показываются один раз — сохраните их в секретах вашего сервиса.
      </p>
      {secrets.apiToken ? (
        <SecretRow
          label="API-токен"
          value={secrets.apiToken}
          testId="chat-bot-token-value"
          onError={onError}
        />
      ) : null}
      {secrets.webhookSecret ? (
        <SecretRow
          label="Секрет подписи webhook"
          value={secrets.webhookSecret}
          testId="chat-bot-webhook-secret-value"
          onError={onError}
        />
      ) : null}
    </div>
  );
}
