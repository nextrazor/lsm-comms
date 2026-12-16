import { Forward, Trash2 } from "lucide-react";
import { Button } from "../ui/Primitives";

export interface SelectionActionBarProps {
  count: number;
  /** Moderators delete anything; others only when every selected message is their own. */
  canDelete: boolean;
  busy: boolean;
  onCancel: () => void;
  onForward: () => void;
  onDelete: () => void;
}

/** Multi-select footer: "Переслать (N)" for every employee, "Удалить (N)" when allowed. */
export function SelectionActionBar({
  count,
  canDelete,
  busy,
  onCancel,
  onForward,
  onDelete,
}: SelectionActionBarProps) {
  return (
    <div
      data-testid="selection-clean-bar"
      className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-elevated px-4 py-2.5 text-xs"
    >
      <span className="font-medium text-fg">
        Выбрано сообщений: <strong className="text-accent">{count}</strong>
      </span>
      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          data-testid="clean-selected-cancel-btn"
          disabled={busy}
          onClick={onCancel}
        >
          Отмена
        </Button>
        <Button
          variant="fill"
          size="sm"
          data-testid="selection-forward-btn"
          disabled={busy || count === 0}
          icon={<Forward className="h-3.5 w-3.5" />}
          onClick={onForward}
        >
          Переслать ({count})
        </Button>
        {canDelete && (
          <Button
            variant="danger"
            size="sm"
            data-testid="clean-selected-submit-btn"
            loading={busy}
            disabled={count === 0}
            icon={<Trash2 className="h-3.5 w-3.5" />}
            onClick={onDelete}
          >
            Удалить ({count})
          </Button>
        )}
      </div>
    </div>
  );
}
