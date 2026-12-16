import { CalendarClock, Clock } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toLocalDateKey, toLocalTimeInput } from "../lib/dateTime";
import { Button, Field, Input, Modal } from "./ui/Primitives";

const toDatetimeLocalValue = (d: Date) => `${toLocalDateKey(d)}T${toLocalTimeInput(d)}`;

export function ScheduleMessageModal({
  messagePreview,
  submitting,
  onClose,
  onConfirm,
}: {
  messagePreview: string;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (scheduledForIso: string) => void;
}) {
  const [initialDateTimeValue] = useState(() =>
    toDatetimeLocalValue(new Date(Date.now() + 10 * 60_000)),
  );
  const [dateTimeValue, setDateTimeValue] = useState(initialDateTimeValue);
  const [localError, setLocalError] = useState<string | null>(null);
  const isDirty = dateTimeValue !== initialDateTimeValue;

  function applyPreset(minutesFromNow: number | "tomorrow_9am") {
    setLocalError(null);
    const target = new Date();
    if (minutesFromNow === "tomorrow_9am") {
      target.setDate(target.getDate() + 1);
      target.setHours(9, 0, 0, 0);
    } else target.setTime(Date.now() + minutesFromNow * 60_000);
    setDateTimeValue(toDatetimeLocalValue(target));
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const parsed = new Date(dateTimeValue);
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() < Date.now() + 5_000)
      return setLocalError("Выберите дату и время в будущем");
    setLocalError(null);
    onConfirm(parsed.toISOString());
  }

  return (
    <Modal
      open
      onClose={onClose}
      dirty={isDirty}
      disabled={submitting}
      size="sm"
      testId="schedule-message-modal"
      ariaLabel="Отложить отправку"
      title="Отложить отправку"
      icon={<CalendarClock className="h-4 w-4 text-accent" />}
      bodyClassName="p-4"
      footer={({ requestClose }) => (
        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" disabled={submitting} onClick={requestClose}>
            Отмена
          </Button>
          <Button
            type="submit"
            form="schedule-message-form"
            variant="primary"
            loading={submitting}
            data-testid="schedule-confirm-btn"
            icon={!submitting ? <Clock className="h-3.5 w-3.5" /> : undefined}
          >
            {submitting ? "Сохранение..." : "Запланировать"}
          </Button>
        </div>
      )}
    >
      <form id="schedule-message-form" onSubmit={handleSubmit} className="space-y-3">
        <div className="rounded-xl border border-line bg-canvas px-3 py-2 text-xs text-fg-secondary">
          <div className="mb-0.5 text-[10px] font-medium uppercase tracking-wide text-fg-muted">
            Сообщение
          </div>
          <div className="line-clamp-3 whitespace-pre-wrap break-words">{messagePreview}</div>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              [5, "Через 5 минут"],
              [30, "Через 30 минут"],
              [60, "Через 1 час"],
              ["tomorrow_9am", "Завтра в 09:00"],
            ] as const
          ).map(([val, label]) => (
            <button
              key={String(val)}
              type="button"
              onClick={() => applyPreset(val)}
              className="rounded-xl border border-line bg-tint px-2.5 py-1.5 text-xs text-fg-secondary transition-colors hover:bg-surface-hover"
            >
              {label}
            </button>
          ))}
        </div>
        <Field label="Дата и время отправки" error={localError}>
          <Input
            type="datetime-local"
            data-testid="schedule-datetime-input"
            min={toDatetimeLocalValue(new Date())}
            value={dateTimeValue}
            onChange={(e) => {
              setDateTimeValue(e.target.value);
              setLocalError(null);
            }}
          />
        </Field>
      </form>
    </Modal>
  );
}
