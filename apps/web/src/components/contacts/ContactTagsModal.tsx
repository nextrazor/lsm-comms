import { buildQuickTagPool, type PublicUser } from "@lsm/shared/client";
import { Plus, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { appendTagUnique, MAX_TAG_LENGTH, MAX_TAGS, normalizeTag } from "../../lib/tagHelpers";
import { getAvatarGradient, getInitials, getTagBadgeClass } from "../../lib/uiHelpers";
import { Button, Input, Modal } from "../ui/Primitives";

export interface ContactTagsModalProps {
  user: PublicUser | null;
  availableTags: string[];
  quickTagPool: string[];
  onClose: () => void;
  onSave: (userId: string, tags: string[]) => Promise<void>;
}

export function ContactTagsModal({
  user,
  availableTags,
  quickTagPool,
  onClose,
  onSave,
}: ContactTagsModalProps) {
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [sessionPoolTags, setSessionPoolTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      setDraftTags(user.tags.slice(0, MAX_TAGS));
      setTagInput("");
      setSaveError(null);
    }
  }, [user]);

  const effectiveQuickPool = useMemo(
    () =>
      buildQuickTagPool({
        availableTags,
        customPoolTags: [...quickTagPool, ...sessionPoolTags],
        draftTags,
      }),
    [availableTags, quickTagPool, sessionPoolTags, draftTags],
  );

  const handleAddTagFromInput = () => {
    const cleaned = normalizeTag(tagInput);
    if (!cleaned) return;
    setDraftTags((prev) => appendTagUnique(prev, cleaned));
    setSessionPoolTags((prev) => appendTagUnique(prev, cleaned));
    setTagInput("");
  };

  const handleClose = () => {
    if (saving) return;
    setDraftTags([]);
    setTagInput("");
    setSaveError(null);
    onClose();
  };

  const handleSave = async () => {
    if (!user || saving) return;
    const pendingTag = normalizeTag(tagInput);
    const nextTags = appendTagUnique(draftTags, tagInput);
    if (pendingTag) setSessionPoolTags((prev) => appendTagUnique(prev, pendingTag));
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(user.id, nextTags);
      setDraftTags([]);
      setTagInput("");
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Не удалось сохранить теги пользователя");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={Boolean(user)}
      onClose={handleClose}
      dirty={Boolean(
        user && (tagInput.trim() || JSON.stringify(draftTags) !== JSON.stringify(user.tags ?? [])),
      )}
      disabled={saving}
      testId="contact-tags-modal"
      ariaLabel={user ? `Теги сотрудника ${user.displayName}` : "Теги сотрудника"}
      size="md"
      icon={
        user ? (
          <div
            className={`flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br text-sm font-semibold text-white ${getAvatarGradient(user.displayName)}`}
          >
            {getInitials(user.displayName)}
          </div>
        ) : undefined
      }
      title={user?.displayName ?? ""}
      subtitle={`Теги сотрудника (${draftTags.length}/${MAX_TAGS})`}
      footer={({ requestClose }) => (
        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" disabled={saving} onClick={requestClose}>
            Отмена
          </Button>
          <Button
            data-testid="save-contact-tags-btn"
            loading={saving}
            onClick={() => void handleSave()}
          >
            Сохранить
          </Button>
        </div>
      )}
    >
      <div className="space-y-4">
        <div>
          <div className="mb-2 text-xs font-medium text-fg-muted">Текущие теги</div>
          <div className="flex min-h-[38px] flex-wrap items-center gap-1.5 rounded-xl border border-line bg-canvas/70 p-2.5">
            {draftTags.length > 0 ? (
              draftTags.map((tag) => (
                <span
                  key={tag}
                  className={`inline-flex items-center gap-1 rounded-full border py-0.5 pr-1.5 pl-2.5 text-xs font-medium ${getTagBadgeClass(tag)}`}
                >
                  #{tag}
                  <button
                    type="button"
                    onClick={() =>
                      setDraftTags((p) => p.filter((i) => i.toLowerCase() !== tag.toLowerCase()))
                    }
                    aria-label={`Удалить тег ${tag}`}
                    className="flex h-4 w-4 items-center justify-center rounded-full hover:bg-black/25"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))
            ) : (
              <span className="text-xs text-fg-muted">Теги не назначены</span>
            )}
          </div>
        </div>
        <div>
          <div className="mb-1.5 text-xs font-medium text-fg-muted">Добавить тег</div>
          <div className="flex items-center gap-2">
            <Input
              data-testid="contact-tag-input"
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleAddTagFromInput();
                }
              }}
              maxLength={MAX_TAG_LENGTH + 4}
              placeholder="Например: Backend, DevOps..."
              disabled={saving || draftTags.length >= MAX_TAGS}
              className="flex-1"
            />
            <Button
              data-testid="contact-tag-add-btn"
              disabled={saving || draftTags.length >= MAX_TAGS || !normalizeTag(tagInput)}
              onClick={handleAddTagFromInput}
              title="Добавить тег"
              aria-label="Добавить тег"
              className="h-9 w-9 !px-0 shrink-0"
            >
              <Plus className="h-4 w-4" />
            </Button>
          </div>
        </div>
        <div>
          <div className="mb-2 text-xs font-medium text-fg-muted">Быстрый выбор</div>
          <div data-testid="quick-tag-pool" className="flex flex-wrap gap-1.5">
            {effectiveQuickPool.map((preset) => {
              const selected = draftTags.some((t) => t.toLowerCase() === preset.toLowerCase());
              return (
                <button
                  key={preset}
                  type="button"
                  data-testid={`quick-tag-pool-item-${preset}`}
                  disabled={saving || (!selected && draftTags.length >= MAX_TAGS)}
                  onClick={() =>
                    setDraftTags((p) =>
                      selected
                        ? p.filter((i) => i.toLowerCase() !== preset.toLowerCase())
                        : appendTagUnique(p, preset),
                    )
                  }
                  className={`rounded-full px-2.5 py-1 text-xs font-medium transition disabled:opacity-45 ${
                    selected
                      ? "bg-accent text-white shadow-sm"
                      : "border border-line bg-surface-elevated text-fg-secondary hover:bg-surface-hover hover:text-fg"
                  }`}
                >
                  #{preset}
                </button>
              );
            })}
          </div>
        </div>
        {saveError && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/12 px-3 py-2 text-xs text-rose-300">
            {saveError}
          </div>
        )}
      </div>
    </Modal>
  );
}
