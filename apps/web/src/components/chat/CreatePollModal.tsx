import { BarChart2, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Button, Field, Input, Modal } from "../ui/Primitives";

interface PollOptionDraft {
  id: string;
  value: string;
}

const createInitialPollOptions = (): PollOptionDraft[] => [
  { id: "opt-1", value: "" },
  { id: "opt-2", value: "" },
];

export interface CreatePollModalProps {
  open: boolean;
  onClose: () => void;
  onCreatePoll: (body: {
    question: string;
    options: string[];
    allowMultiple: boolean;
    isAnonymous: boolean;
  }) => Promise<void>;
}

export function CreatePollModal({ open, onClose, onCreatePoll }: CreatePollModalProps) {
  const [question, setQuestion] = useState("");
  const nextOptionIdRef = useRef(2);
  const [options, setOptions] = useState<PollOptionDraft[]>(createInitialPollOptions);
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setQuestion("");
      nextOptionIdRef.current = 2;
      setOptions(createInitialPollOptions());
      setAllowMultiple(false);
      setIsAnonymous(false);
      setSubmitting(false);
      setError(null);
    }
  }, [open]);
  if (!open) return null;
  const cleanedOptions = options.map((o) => o.value.trim()).filter(Boolean);
  const canSubmit = question.trim().length > 0 && cleanedOptions.length >= 2 && !submitting;
  const isDirty =
    question.trim().length > 0 ||
    options.some((o) => o.value.trim().length > 0) ||
    options.length > 2 ||
    allowMultiple ||
    isAnonymous;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      await onCreatePoll({
        question: question.trim(),
        options: cleanedOptions,
        allowMultiple,
        isAnonymous,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать опрос");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      dirty={isDirty}
      disabled={submitting}
      size="md"
      testId="create-poll-modal"
      ariaLabel="Создать опрос"
      title="Новый опрос"
      icon={<BarChart2 className="h-4 w-4 text-accent" />}
      bodyClassName="lsm-scroll flex-1 min-h-0 overflow-y-auto p-4"
      footer={({ requestClose }) => (
        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" disabled={submitting} onClick={requestClose}>
            Отмена
          </Button>
          <Button
            type="submit"
            form="create-poll-form"
            variant="primary"
            data-testid="poll-submit-btn"
            disabled={!canSubmit}
            loading={submitting}
          >
            Создать опрос
          </Button>
        </div>
      )}
    >
      <form id="create-poll-form" onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <Field label="Вопрос">
          <Input
            required
            maxLength={300}
            autoFocus
            data-testid="poll-question-input"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Например: Когда проводим ретро?"
          />
        </Field>
        <div className="space-y-2">
          <p className="block text-xs font-medium text-fg-secondary">
            Варианты ответа ({options.length}/10)
          </p>
          {options.map((opt, idx) => (
            <div key={opt.id} className="flex items-center gap-2">
              <Input
                maxLength={140}
                data-testid={`poll-option-input-${idx}`}
                value={opt.value}
                onChange={(e) =>
                  setOptions((p) =>
                    p.map((o) => (o.id === opt.id ? { ...o, value: e.target.value } : o)),
                  )
                }
                placeholder={`Вариант ${idx + 1}`}
                className="flex-1 text-xs"
              />
              {options.length > 2 && (
                <button
                  type="button"
                  onClick={() => setOptions((p) => p.filter((o) => o.id !== opt.id))}
                  title="Удалить вариант"
                  className="rounded-lg p-1.5 text-fg-muted transition hover:bg-red-500/20 hover:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
          {options.length < 10 && (
            <button
              type="button"
              data-testid="poll-add-option-btn"
              onClick={() =>
                setOptions((p) => {
                  if (p.length >= 10) return p;
                  nextOptionIdRef.current += 1;
                  return [...p, { id: `opt-${nextOptionIdRef.current}`, value: "" }];
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-line-strong px-3 py-1.5 text-xs font-medium text-accent transition hover:border-accent/50 hover:bg-accent-soft"
            >
              <Plus className="h-3.5 w-3.5" />
              Добавить вариант
            </button>
          )}
        </div>
        <div className="space-y-2 rounded-xl border border-line bg-canvas/70 p-3">
          {[
            {
              testId: "poll-allow-multiple-checkbox",
              checked: allowMultiple,
              onChange: setAllowMultiple,
              label: "Выбор нескольких вариантов",
            },
            {
              testId: "poll-anonymous-checkbox",
              checked: isAnonymous,
              onChange: setIsAnonymous,
              label: "Анонимное голосование",
            },
          ].map((c) => (
            <label
              key={c.testId}
              className="flex cursor-pointer items-center gap-2.5 text-xs text-fg-secondary"
            >
              <input
                type="checkbox"
                data-testid={c.testId}
                checked={c.checked}
                onChange={(e) => c.onChange(e.target.checked)}
                className="rounded border-line-strong bg-surface text-accent focus:ring-accent"
              />
              <span>{c.label}</span>
            </label>
          ))}
        </div>
        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-950/60 px-3 py-2 text-xs text-red-200">
            {error}
          </div>
        )}
      </form>
    </Modal>
  );
}
