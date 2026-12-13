interface ExchangeSyncDirectionsCardProps {
  pushMeetingsEnabled: boolean;
  syncCalendarEnabled: boolean;
  syncMailEnabled: boolean;
  onChangePushMeetings: (next: boolean) => void;
  onChangeSyncCalendar: (next: boolean) => void;
  onChangeSyncMail: (next: boolean) => void;
}

export function ExchangeSyncDirectionsCard({
  pushMeetingsEnabled,
  syncCalendarEnabled,
  syncMailEnabled,
  onChangePushMeetings,
  onChangeSyncCalendar,
  onChangeSyncMail,
}: ExchangeSyncDirectionsCardProps) {
  const rows = [
    [
      "Передавать встречи LSM.Comms в Outlook / Exchange",
      "Создание, перенос, отмена и повторения автоматически отправляются в ваш Exchange",
      pushMeetingsEnabled,
      onChangePushMeetings,
    ],
    [
      "Загружать встречи из Outlook в календарь LSM.Comms",
      "Внешние события Outlook отображаются в календаре с бейджем «Outlook» (без дублей)",
      syncCalendarEnabled,
      onChangeSyncCalendar,
    ],
    [
      "Синхронизировать почту Exchange (Входящие / Отправленные)",
      "Чтение, поиск и отправка писем прямо во вкладке «Почта» в LSM.Comms",
      syncMailEnabled,
      onChangeSyncMail,
    ],
  ] as const;

  return (
    <div className="space-y-1.5 rounded-2xl border border-line bg-surface-subtle p-3.5">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-secondary">
        Направления синхронизации
      </div>
      <div className="divide-y divide-line">
        {rows.map(([title, desc, value, onChange]) => (
          <div
            key={title}
            className="flex items-center justify-between gap-3 py-2 first:pt-1 last:pb-0 text-xs"
          >
            <div className="min-w-0">
              <div className="font-medium text-fg">{title}</div>
              <div className="mt-0.5 text-[11px] leading-snug text-fg-secondary">{desc}</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={value}
              aria-label={title}
              onClick={() => onChange(!value)}
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${value ? "bg-accent justify-end" : "bg-tint-strong border border-line-strong justify-start"}`}
            >
              <span
                className={`h-4 w-4 rounded-full shadow-xs ${value ? "bg-white" : "bg-white dark:bg-slate-400"}`}
              />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
