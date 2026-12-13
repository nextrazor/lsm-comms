import type { PlushkinResponseStyle, PlushkinUserPreferencesDTO } from "@lsm/shared/client";
import { Check, Loader2, Plus, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { useDismissible } from "../ui/Primitives";

const STYLE_OPTIONS: ReadonlyArray<{ id: PlushkinResponseStyle; label: string }> = [
  { id: "balanced", label: "Баланс" },
  { id: "concise", label: "Кратко" },
  { id: "detailed", label: "Подробно" },
  { id: "technical", label: "Технично" },
];

export function PlushkinSettingsPopover({
  token,
  hasMessages,
  onResetContext,
  resetting,
}: {
  token: string;
  hasMessages?: boolean;
  onResetContext?: () => void;
  resetting?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState<PlushkinUserPreferencesDTO>({
    responseStyle: "balanced",
    customInstructions: "",
    memoryNotes: [],
  });
  const [memoryDraft, setMemoryDraft] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedOk, setSavedOk] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  useDismissible(open, () => setOpen(false), [wrapRef]);

  useEffect(() => {
    if (!open || loaded || !token) return;
    let alive = true;
    void api
      .getPlushkinPreferences(token)
      .then((res) => {
        if (alive) {
          setPrefs(res.preferences);
          setLoaded(true);
        }
      })
      .catch((err) => {
        if (alive) setErrMsg(err instanceof Error ? err.message : "Не удалось загрузить настройки");
      });
    return () => {
      alive = false;
    };
  }, [open, loaded, token]);

  const handleSave = async () => {
    if (saving || !token) return;
    setSaving(true);
    setErrMsg(null);
    setSavedOk(false);
    try {
      const res = await api.updatePlushkinPreferences(token, prefs);
      setPrefs(res.preferences);
      setSavedOk(true);
      window.setTimeout(() => setSavedOk(false), 1800);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Не удалось сохранить настройки");
    } finally {
      setSaving(false);
    }
  };

  const memoryNotes = prefs.memoryNotes ?? [];
  const hasCustom =
    prefs.responseStyle !== "balanced" ||
    prefs.customInstructions.trim().length > 0 ||
    memoryNotes.length > 0;

  const addMemoryNote = () => {
    const clean = memoryDraft.trim().slice(0, 200);
    if (!clean || memoryNotes.includes(clean)) return;
    setPrefs((p) => ({ ...p, memoryNotes: [...(p.memoryNotes ?? []), clean].slice(0, 15) }));
    setMemoryDraft("");
  };

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        data-testid="plushkin-prefs-btn"
        aria-expanded={open}
        onClick={() => setOpen((p) => !p)}
        title="Стиль ответов и персональные инструкции Плюшкина"
        className={`inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[10.5px] font-medium transition-colors ${
          open || hasCustom
            ? "border-accent/45 bg-accent-soft text-accent"
            : "border-line bg-tint text-fg-secondary hover:bg-tint-strong hover:text-fg"
        }`}
      >
        <SlidersHorizontal className="h-2.5 w-2.5" />
        <span>Стиль</span>
      </button>

      {open && (
        <div
          data-testid="plushkin-prefs-popover"
          className="lsm-floating-surface animate-lsm-pop absolute bottom-full right-0 z-40 mb-2 w-80 rounded-2xl border border-line-strong bg-surface-elevated p-3 shadow-2xl space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-fg">Персонализация Плюшкина</span>
            <button
              type="button"
              aria-label="Закрыть настройки"
              onClick={() => setOpen(false)}
              className="rounded-md p-0.5 text-fg-muted hover:bg-tint-strong hover:text-fg"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="space-y-1">
            <div className="text-[10.5px] font-medium text-fg-muted">Стиль ответов</div>
            <div className="grid grid-cols-4 gap-1 rounded-lg bg-tint p-0.5">
              {STYLE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`plushkin-style-${opt.id}`}
                  aria-pressed={prefs.responseStyle === opt.id}
                  onClick={() => setPrefs((p) => ({ ...p, responseStyle: opt.id }))}
                  className={`rounded-md px-1.5 py-1 text-[10.5px] font-medium transition-colors ${
                    prefs.responseStyle === opt.id
                      ? "bg-accent text-white shadow-xs"
                      : "text-fg-secondary hover:text-fg"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="plushkin-custom-instr"
              className="block text-[10.5px] font-medium text-fg-muted"
            >
              Персональные инструкции (Custom Instructions)
            </label>
            <textarea
              id="plushkin-custom-instr"
              data-testid="plushkin-custom-instructions-input"
              rows={3}
              maxLength={1500}
              value={prefs.customInstructions}
              onChange={(e) => setPrefs((p) => ({ ...p, customInstructions: e.target.value }))}
              placeholder="Например: отвечай на русском, приводи примеры на TypeScript и чек-листы проверок..."
              className="w-full resize-none rounded-xl border border-line bg-surface px-2.5 py-2 text-xs text-fg placeholder:text-fg-dim focus:border-accent/60 focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-medium text-fg-muted">
                Память Плюшкина (между тредами)
              </span>
              <div className="flex items-center gap-2">
                {memoryNotes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPrefs((p) => ({ ...p, memoryNotes: [] }))}
                    className="text-[10px] font-medium text-fg-dim hover:text-rose-500 transition-colors"
                  >
                    Очистить
                  </button>
                )}
                <span className="font-mono text-[9.5px] text-fg-dim">{memoryNotes.length}/15</span>
              </div>
            </div>
            {memoryNotes.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {memoryNotes.map((note) => (
                  <span
                    key={note}
                    className="inline-flex max-w-full items-center gap-1 rounded-full border border-line bg-tint px-2 py-0.5 text-[10.5px] text-fg-secondary"
                  >
                    <span className="truncate">{note}</span>
                    <button
                      type="button"
                      aria-label={`Удалить из памяти: ${note}`}
                      onClick={() =>
                        setPrefs((p) => ({
                          ...p,
                          memoryNotes: (p.memoryNotes ?? []).filter((x) => x !== note),
                        }))
                      }
                      className="shrink-0 text-fg-dim hover:text-rose-500"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-center gap-1">
              <input
                type="text"
                data-testid="plushkin-memory-input"
                value={memoryDraft}
                onChange={(e) => setMemoryDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addMemoryNote();
                  }
                }}
                placeholder="Запомнить факт (стек, роль, часовой пояс)..."
                className="h-7 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 text-[11px] text-fg placeholder:text-fg-dim focus:border-accent/60 focus:outline-none"
              />
              <button
                type="button"
                data-testid="plushkin-memory-add-btn"
                disabled={!memoryDraft.trim()}
                onClick={addMemoryNote}
                aria-label="Добавить в память"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-tint text-fg-secondary hover:bg-tint-strong hover:text-fg disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {errMsg && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/12 px-2.5 py-1.5 text-[11px] text-rose-600 dark:text-rose-300">
              {errMsg}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-line pt-2.5">
            {hasMessages && onResetContext ? (
              <button
                type="button"
                data-testid="plushkin-reset-context-btn"
                disabled={resetting}
                onClick={() => {
                  setOpen(false);
                  onResetContext();
                }}
                title="Очистить историю контекста только текущего чата (долговременная память сохранится)"
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-tint px-2 text-[11px] font-medium text-fg-secondary hover:bg-tint-strong hover:text-fg disabled:opacity-45"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Сбросить контекст чата</span>
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              data-testid="plushkin-prefs-save-btn"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-accent px-3 text-[11px] font-semibold text-white hover:bg-accent-hover disabled:opacity-50 transition-colors"
            >
              {saving ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : savedOk ? (
                <Check className="h-3 w-3" />
              ) : null}
              <span>{savedOk ? "Сохранено" : "Сохранить"}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
