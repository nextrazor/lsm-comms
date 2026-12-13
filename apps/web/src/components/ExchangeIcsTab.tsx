import type { CalendarFeedInfoDTO } from "@lsm/shared/client";
import { CalendarDays, Check, Copy, Loader2, RefreshCw } from "lucide-react";

export function ExchangeIcsTab({
  feed,
  feedLoading,
  rotatingFeed,
  copiedField,
  onCopyFeed,
  onRotateFeed,
}: {
  feed: CalendarFeedInfoDTO | null;
  feedLoading: boolean;
  rotatingFeed: boolean;
  copiedField: "webcal" | "https" | null;
  onCopyFeed: (kind: "webcal" | "https") => void;
  onRotateFeed: () => void;
}) {
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-line bg-surface-subtle p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-fg">
          <CalendarDays className="h-4 w-4 text-accent" />
          <span>Персональная календарная подписка (RFC 5545 / .ics)</span>
        </div>
        <p className="text-xs leading-relaxed text-fg-secondary">
          Подходит для локального <strong>Outlook (Windows / macOS)</strong>, Outlook Web и Apple
          Calendar даже без ввода пароля от Exchange. Все ваши запланированные встречи LSM.Comms
          (включая повторения и ссылки на ВКС) будут автоматически появляться в Outlook.
        </p>
        {feedLoading || !feed ? (
          <div className="flex items-center gap-2 py-4 text-xs text-fg-muted">
            <Loader2 className="h-4 w-4 animate-spin text-accent" />
            Генерация ссылки подписки...
          </div>
        ) : (
          <div className="space-y-3">
            {(
              [
                [
                  "webcal",
                  "Ссылка webcal:// (для быстрого добавления в Outlook Desktop)",
                  feed.webcalUrl,
                  true,
                ],
                ["https", "Прямая HTTPS-ссылка (.ics)", feed.httpsUrl, false],
              ] as const
            ).map(([kind, lbl, val, primary]) => (
              <div key={kind}>
                <label
                  htmlFor={`calendar-feed-${kind}-input`}
                  className="mb-1 block text-[11px] font-medium text-fg-secondary"
                >
                  {lbl}
                </label>
                <div className="flex gap-2">
                  <input
                    id={`calendar-feed-${kind}-input`}
                    type="text"
                    readOnly
                    data-testid={`calendar-feed-${kind}-input`}
                    value={val}
                    className={`min-w-0 flex-1 rounded-xl border border-line-strong bg-surface px-3 py-2 font-mono text-[11px] ${primary ? "text-accent" : "text-fg-secondary"}`}
                  />
                  <button
                    type="button"
                    onClick={() => onCopyFeed(kind)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium ${primary ? "bg-accent text-white hover:bg-accent-hover" : "border border-line-strong bg-surface-elevated text-fg hover:bg-surface-hover"}`}
                  >
                    {copiedField === kind ? (
                      <Check className={`h-3.5 w-3.5 ${primary ? "" : "text-emerald-400"}`} />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedField === kind && primary ? "Скопировано" : "Копировать"}
                  </button>
                </div>
              </div>
            ))}
            <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-fg-muted">
              <span>Токен привязан к вашему аккаунту. Можно перевыпустить в любой момент.</span>
              <button
                type="button"
                data-testid="calendar-feed-rotate-btn"
                disabled={rotatingFeed}
                onClick={onRotateFeed}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line-strong bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-fg hover:bg-surface-hover"
              >
                <RefreshCw className={`h-3 w-3 ${rotatingFeed ? "animate-spin" : ""}`} />
                Обновить токен
              </button>
            </div>
          </div>
        )}
      </div>
      <div className="rounded-2xl border border-line bg-surface-subtle p-4 text-xs text-fg-secondary space-y-1.5">
        <div className="font-semibold text-fg">Как подключить в локальном Outlook:</div>
        <ol className="list-decimal list-inside space-y-1 text-fg-secondary">
          <li>Откройте раздел «Календарь» в Outlook → «Добавить календарь».</li>
          <li>Выберите «Подписаться из Интернета» (Subscribe from web).</li>
          <li>Вставьте скопированную ссылку и задайте имя «LSM.Comms».</li>
        </ol>
      </div>
    </div>
  );
}
