import type { ExchangeScheduledMailDTO } from "@lsm/shared/client";
import { Clock, Keyboard, X } from "lucide-react";
import { Modal } from "../ui/Primitives";

export function MailScheduledRailSection({
  scheduledMail,
  onCancelScheduledMail,
}: {
  scheduledMail: ExchangeScheduledMailDTO[];
  onCancelScheduledMail?: (id: string) => Promise<void>;
}) {
  if (scheduledMail.length === 0) return null;
  return (
    <div className="border-t border-white/[0.06] pt-2.5 space-y-1">
      <div className="flex items-center gap-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-sky-300">
        <Clock className="h-3 w-3" />
        <span>Отложенные ({scheduledMail.length})</span>
      </div>
      {scheduledMail.slice(0, 4).map((item) => (
        <div
          key={item.id}
          className="flex items-center justify-between gap-1.5 rounded-lg bg-surface-elevated/70 px-2 py-1.5 text-[11px]"
        >
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium text-slate-200">{item.subject}</div>
            <div className="truncate text-[10px] text-slate-400">
              {new Date(item.scheduledAt).toLocaleString("ru-RU", {
                day: "2-digit",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </div>
          </div>
          {onCancelScheduledMail && (
            <button
              type="button"
              title="Отменить отправку и открыть в редакторе"
              onClick={() => void onCancelScheduledMail(item.id)}
              className="shrink-0 rounded p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

const SHORTCUTS: Array<[string, string]> = [
  ["J / K", "Следующее / предыдущее письмо"],
  ["C", "Написать новое письмо"],
  ["R", "Ответить на выбранное письмо"],
  ["A", "Ответить всем"],
  ["F", "Переслать письмо"],
  ["S", "Поставить или снять флажок"],
  ["U", "Отметить прочитанным / непрочитанным"],
  ["E", "Отправить в архив"],
  ["Delete", "Удалить выбранное письмо"],
  ["/", "Перейти к поиску по почте"],
  ["?", "Показать эту справку"],
];

export function MailShortcutsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      testId="mail-shortcuts-modal"
      ariaLabel="Горячие клавиши почты"
      size="md"
      icon={
        <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
          <Keyboard className="h-4 w-4" />
        </div>
      }
      title="Горячие клавиши почты"
      subtitle="Быстрая навигация и разбор входящих с клавиатуры"
    >
      <div className="divide-y divide-white/[0.06] text-xs">
        {SHORTCUTS.map(([keys, desc]) => (
          <div key={keys} className="flex items-center justify-between gap-4 py-2">
            <span className="text-slate-300">{desc}</span>
            <kbd className="rounded-md border border-white/15 bg-surface-elevated px-2 py-0.5 font-mono text-[11px] font-semibold text-white">
              {keys}
            </kbd>
          </div>
        ))}
      </div>
    </Modal>
  );
}
