export interface InlineConfirmProps {
  prompt: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  tone?: "danger" | "accent";
  testId?: string;
}

/** Two-step inline confirmation ("Отозвать?" → "Отозвать" / "Отмена") replacing a destructive icon. */
export function InlineConfirm({
  prompt,
  confirmLabel,
  onConfirm,
  onCancel,
  busy = false,
  tone = "danger",
  testId,
}: InlineConfirmProps) {
  const confirmCls =
    tone === "danger"
      ? "bg-rose-600 text-white hover:bg-rose-500"
      : "bg-accent-fill text-white hover:bg-accent-hover";
  return (
    <fieldset
      aria-label={prompt}
      data-testid={testId}
      className="m-0 inline-flex shrink-0 items-center gap-1.5 border-0 p-0"
    >
      <span className="text-xs font-medium text-fg-secondary">{prompt}</span>
      <button
        type="button"
        disabled={busy}
        data-testid={testId ? `${testId}-yes` : undefined}
        onClick={onConfirm}
        className={`rounded-md px-2 py-1 text-xs font-semibold transition disabled:opacity-50 ${confirmCls}`}
      >
        {confirmLabel}
      </button>
      <button
        type="button"
        disabled={busy}
        data-testid={testId ? `${testId}-no` : undefined}
        onClick={onCancel}
        className="rounded-md px-2 py-1 text-xs font-medium text-fg-muted transition hover:bg-tint-strong hover:text-fg disabled:opacity-50"
      >
        Отмена
      </button>
    </fieldset>
  );
}
