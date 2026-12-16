import { formatDateEntityDisplay, normalizeSafeHttpUrlInput } from "@lsm/shared/client";
import { Calendar, Link2 } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toLocalDateKey, toLocalTimeInput } from "../../lib/dateTime";
import { Button, Field, Input, Modal } from "../ui/Primitives";

export interface FormatLinkPopoverProps {
  open: boolean;
  initialLabel: string;
  onApply: (url: string, label: string) => void;
  onClose: () => void;
}

export function FormatLinkPopover({
  open,
  initialLabel,
  onApply,
  onClose,
}: FormatLinkPopoverProps) {
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState(initialLabel);
  const [validationError, setValidationError] = useState<string | null>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setUrl("");
      setLabel(initialLabel);
      setValidationError(null);
    }
  }, [open, initialLabel]);
  if (!open || typeof document === "undefined") return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const safe = normalizeSafeHttpUrlInput(url);
    if (!safe)
      return setValidationError(
        "Укажите корректный HTTP или HTTPS адрес (например, https://example.com)",
      );
    onApply(safe, label);
  };

  const isDirty = url.trim().length > 0 || label !== initialLabel;

  return createPortal(
    <Modal
      open={open}
      onClose={onClose}
      dirty={isDirty}
      title="Добавить ссылку"
      icon={<Link2 className="h-4 w-4 text-accent" />}
      size="sm"
      zIndexClass="z-[90]"
      testId="format-link-popover"
      initialFocusRef={urlInputRef}
      bodyClassName="p-4"
      footer={({ requestClose }) => (
        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={requestClose}>
            Отмена
          </Button>
          <Button
            type="submit"
            form="format-link-form"
            variant="primary"
            size="sm"
            data-testid="format-link-submit-btn"
          >
            Применить
          </Button>
        </div>
      )}
    >
      <form id="format-link-form" onSubmit={handleSubmit} className="space-y-3">
        <Field label="URL (HTTP / HTTPS)">
          <Input
            ref={urlInputRef}
            type="text"
            data-testid="format-link-url-input"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (validationError) setValidationError(null);
            }}
            placeholder="https://example.com"
            className="text-xs"
          />
        </Field>
        <Field label="Текст ссылки (необязательно)">
          <Input
            type="text"
            data-testid="format-link-label-input"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Название ссылки"
            className="text-xs"
          />
        </Field>
        {validationError && (
          <div
            data-testid="format-link-error"
            className="rounded-xl border border-red-500/35 bg-red-500/15 px-3 py-2 text-[11px] text-red-300"
          >
            {validationError}
          </div>
        )}
      </form>
    </Modal>,
    document.body,
  );
}

export interface FormatDatePopoverProps {
  open: boolean;
  initialLabel: string;
  onApply: (isoDate: Date, label: string) => void;
  onClose: () => void;
}

export function FormatDatePopover({
  open,
  initialLabel,
  onApply,
  onClose,
}: FormatDatePopoverProps) {
  const [dateValue, setDateValue] = useState("");
  const [timeValue, setTimeValue] = useState("");
  const [label, setLabel] = useState(initialLabel);
  const [touched, setTouched] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);

  const applyPreset = useCallback((dt: Date, markTouched = true) => {
    setDateValue(toLocalDateKey(dt));
    setTimeValue(toLocalTimeInput(dt));
    setValidationError(null);
    if (markTouched) setTouched(true);
  }, []);
  useEffect(() => {
    if (open) {
      applyPreset(new Date(), false);
      setLabel(initialLabel);
      setTouched(false);
    }
  }, [open, initialLabel, applyPreset]);

  const parsedDate = useMemo(() => {
    if (!dateValue) return null;
    const dt = new Date(`${dateValue}T${timeValue || "00:00"}:00`);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }, [dateValue, timeValue]);
  const preview = useMemo(
    () => (parsedDate ? formatDateEntityDisplay(parsedDate.toISOString()) : null),
    [parsedDate],
  );

  if (!open || typeof document === "undefined") return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!parsedDate) return setValidationError("Выберите корректную дату и время");
    onApply(parsedDate, label);
  };

  const isDirty = touched || label !== initialLabel;

  return createPortal(
    <Modal
      open={open}
      onClose={onClose}
      dirty={isDirty}
      title="Вставить дату"
      icon={<Calendar className="h-4 w-4 text-accent" />}
      size="sm"
      zIndexClass="z-[90]"
      testId="format-date-popover"
      initialFocusRef={dateInputRef}
      bodyClassName="p-4"
      footer={({ requestClose }) => (
        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={requestClose}>
            Отмена
          </Button>
          <Button
            type="submit"
            form="format-date-form"
            variant="primary"
            size="sm"
            data-testid="format-date-submit-btn"
          >
            Вставить
          </Button>
        </div>
      )}
    >
      <form id="format-date-form" onSubmit={handleSubmit} className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {[
            { testId: "format-date-preset-now", label: "Сейчас", build: () => new Date() },
            {
              testId: "format-date-preset-1h",
              label: "+1 час",
              build: () => new Date(Date.now() + 3_600_000),
            },
            {
              testId: "format-date-preset-tomorrow",
              label: "Завтра 10:00",
              build: () => {
                const d = new Date();
                d.setDate(d.getDate() + 1);
                d.setHours(10, 0, 0, 0);
                return d;
              },
            },
          ].map((preset) => (
            <button
              key={preset.testId}
              type="button"
              data-testid={preset.testId}
              onClick={() => applyPreset(preset.build())}
              className="rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] font-medium hover:bg-surface-hover"
            >
              {preset.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Дата">
            <Input
              ref={dateInputRef}
              type="date"
              data-testid="format-date-input"
              value={dateValue}
              onChange={(e) => {
                setDateValue(e.target.value);
                setTouched(true);
                if (validationError) setValidationError(null);
              }}
              className="text-xs"
            />
          </Field>
          <Field label="Время">
            <Input
              type="time"
              data-testid="format-time-input"
              value={timeValue}
              onChange={(e) => {
                setTimeValue(e.target.value);
                setTouched(true);
                if (validationError) setValidationError(null);
              }}
              className="text-xs"
            />
          </Field>
        </div>
        <Field label="Подпись в тексте (необязательно)">
          <Input
            type="text"
            data-testid="format-date-label-input"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={preview?.short || "Например: Дедлайн"}
            className="text-xs"
          />
        </Field>
        {preview && (
          <div className="rounded-xl border border-line bg-canvas px-3 py-2 text-[11px] text-fg-secondary">
            <div className="font-medium capitalize">{preview.full}</div>
            {preview.relative && <div className="text-fg-muted">{preview.relative}</div>}
          </div>
        )}
        {validationError && (
          <div className="rounded-xl border border-red-500/35 bg-red-500/15 px-3 py-2 text-[11px] text-red-300">
            {validationError}
          </div>
        )}
      </form>
    </Modal>,
    document.body,
  );
}
