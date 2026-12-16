import { buildAuthAssetUrl, type EmojiPackDTO } from "@lsm/shared/client";
import { Check, Copy, Link2, Loader2, Plus, Sparkles, Trash2, Upload, X } from "lucide-react";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { Button, Modal } from "../ui/Primitives";

export const EMOJI_PACKS_CHANGED_EVENT = "lsm:emoji-packs-changed";

function dispatchEmojiPacksChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(EMOJI_PACKS_CHANGED_EVENT));
}

export interface EmojiPackModalProps {
  token: string;
  mode: "view" | "create";
  slug?: string;
  itemId?: string;
  onClose: () => void;
  onPackChanged?: () => void;
}

export function EmojiPackModal({
  token,
  mode,
  slug,
  itemId,
  onClose,
  onPackChanged,
}: EmojiPackModalProps) {
  const [pack, setPack] = useState<EmojiPackDTO | null>(null);
  const [loading, setLoading] = useState(mode === "view");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // Create form state
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const addItemsInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (mode !== "view" || (!slug && !itemId)) return;
    let active = true;
    setLoading(true);
    setError(null);
    const req = slug ? api.getEmojiPackBySlug(token, slug) : api.getEmojiPackByItem(token, itemId!);
    void req
      .then((res) => {
        if (active) setPack(res.pack);
      })
      .catch((err) => {
        if (active)
          setError(err instanceof Error ? err.message : "Не удалось загрузить пак эмодзи");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [mode, slug, itemId, token]);

  const notifyChanged = () => {
    dispatchEmojiPacksChanged();
    onPackChanged?.();
  };

  const handleCopyShareLink = async (packSlug: string) => {
    const shareUrl = `${window.location.origin}/emoji-pack/${encodeURIComponent(packSlug)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      /* ignore clipboard denial */
    }
  };

  const handleCreateSubmit = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError("Введите название пака");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { pack: created } = await api.createEmojiPack(token, {
        title: cleanTitle,
        ...(description.trim() ? { description: description.trim() } : {}),
      });
      let finalPack = created;
      if (selectedFiles.length > 0) {
        const res = await api.uploadEmojiPackItems(
          token,
          created.id,
          selectedFiles.map((file) => ({ file })),
        );
        finalPack = res.pack;
      }
      setPack(finalPack);
      setSelectedFiles([]);
      notifyChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать пак");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleInstall = async () => {
    if (!pack) return;
    setBusy(true);
    setError(null);
    try {
      if (pack.isInstalled) {
        await api.uninstallEmojiPack(token, pack.id);
        setPack({ ...pack, isInstalled: false });
      } else {
        const res = await api.installEmojiPack(token, pack.id);
        setPack(res.pack);
      }
      notifyChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось обновить подписку на пак");
    } finally {
      setBusy(false);
    }
  };

  const handleAddFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!pack || files.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.uploadEmojiPackItems(
        token,
        pack.id,
        files.map((file) => ({ file })),
      );
      setPack(res.pack);
      notifyChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить эмодзи");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteItem = async (targetItemId: string) => {
    if (!pack) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteEmojiPackItem(token, pack.id, targetItemId);
      setPack({
        ...pack,
        items: pack.items.filter((i) => i.id !== targetItemId),
        itemCount: Math.max(0, pack.itemCount - 1),
      });
      notifyChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить эмодзи");
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePack = async () => {
    if (!pack) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteEmojiPack(token, pack.id);
      notifyChanged();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить пак");
      setBusy(false);
    }
  };

  const modalTitle = pack ? pack.title : mode === "create" ? "Создать пак эмодзи" : "Пак эмодзи";
  const isDirty =
    !pack &&
    mode === "create" &&
    (title.trim().length > 0 || description.trim().length > 0 || selectedFiles.length > 0);

  return (
    <Modal
      open
      onClose={onClose}
      dirty={isDirty}
      disabled={busy}
      title={modalTitle}
      size="md"
      footer={
        !loading && !pack && mode === "create"
          ? ({ requestClose }) => (
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={requestClose} disabled={busy}>
                  Отмена
                </Button>
                <Button
                  variant="primary"
                  onClick={() => void handleCreateSubmit()}
                  disabled={busy || !title.trim()}
                  data-testid="emoji-pack-create-submit"
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  <span>Создать пак</span>
                </Button>
              </div>
            )
          : undefined
      }
    >
      <div className="space-y-4" data-testid="emoji-pack-modal">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-fg-muted">
            <Loader2 className="h-4 w-4 animate-spin text-accent" />
            Загрузка пака эмодзи...
          </div>
        ) : !pack && mode === "create" ? (
          <div className="space-y-3">
            <p className="text-xs text-fg-muted">
              Пак сохраняется на сервере и доступен только вам и тем, кому вы отправите ссылку или
              эмодзи из этого пака. Общего списка загруженных паков нет.
            </p>
            <div>
              <label
                htmlFor="emoji-pack-title-field"
                className="mb-1 block text-xs font-medium text-fg-secondary"
              >
                Название пака
              </label>
              <input
                id="emoji-pack-title-field"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={60}
                placeholder="Например: Командные мемы"
                data-testid="emoji-pack-title-input"
                className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-sm text-fg placeholder:text-fg-dim focus:border-accent focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor="emoji-pack-desc-field"
                className="mb-1 block text-xs font-medium text-fg-secondary"
              >
                Описание (необязательно)
              </label>
              <input
                id="emoji-pack-desc-field"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={240}
                placeholder="Краткое описание"
                className="w-full rounded-xl border border-line bg-surface-subtle px-3 py-2 text-sm text-fg placeholder:text-fg-dim focus:border-accent focus:outline-none"
              />
            </div>
            <div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/webp,image/png,image/gif,image/jpeg"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  if (files.length > 0)
                    setSelectedFiles((prev) => [...prev, ...files].slice(0, 30));
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                data-testid="emoji-pack-pick-files-btn"
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong bg-surface-subtle px-4 py-4 text-xs font-medium text-fg-secondary transition hover:border-accent hover:text-fg"
              >
                <Upload className="h-4 w-4 text-accent" />
                <span>Выбрать файлы эмодзи (WebP, PNG, APNG, GIF — до 30 шт.)</span>
              </button>
              {selectedFiles.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {selectedFiles.map((f) => (
                    <span
                      key={`${f.name}-${f.size}-${f.lastModified}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-elevated px-2 py-0.5 text-[11px] text-fg-secondary"
                    >
                      <span className="max-w-[140px] truncate">{f.name}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedFiles((prev) => prev.filter((item) => item !== f))
                        }
                        aria-label="Убрать файл"
                        className="text-fg-dim hover:text-rose-400"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
            {error && <p className="text-xs text-rose-400">{error}</p>}
          </div>
        ) : pack ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
              <div>
                <span>Автор: {pack.createdByName}</span>
                <span className="mx-1.5">·</span>
                <span>Эмодзи: {pack.itemCount}</span>
              </div>
              <button
                type="button"
                data-testid="emoji-pack-copy-link-btn"
                onClick={() => void handleCopyShareLink(pack.slug)}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-subtle px-2.5 py-1 text-xs font-medium text-fg-secondary transition hover:bg-surface-hover hover:text-fg"
              >
                {copiedLink ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Ссылка скопирована</span>
                  </>
                ) : (
                  <>
                    <Link2 className="h-3.5 w-3.5 text-accent" />
                    <span>Поделиться ссылкой</span>
                  </>
                )}
              </button>
            </div>
            {pack.description && <p className="text-xs text-fg-secondary">{pack.description}</p>}

            {pack.items.length === 0 ? (
              <div className="rounded-xl border border-line bg-surface-subtle py-8 text-center text-xs text-fg-dim">
                В этом паке пока нет эмодзи
              </div>
            ) : (
              <div className="grid max-h-64 grid-cols-6 gap-2 overflow-y-auto rounded-xl border border-line bg-surface-subtle p-3">
                {pack.items.map((item) => (
                  <div
                    key={item.id}
                    className="group relative flex aspect-square items-center justify-center rounded-xl bg-surface p-1.5"
                    title={`:${item.shortcode}:`}
                  >
                    <img
                      src={buildAuthAssetUrl("", item.url, token)}
                      alt={item.fallbackEmoji}
                      loading="lazy"
                      className="h-10 w-10 object-contain"
                    />
                    {pack.isOwner && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDeleteItem(item.id)}
                        title="Удалить эмодзи"
                        aria-label="Удалить эмодзи"
                        className="absolute -right-1 -top-1 hidden h-4 w-4 items-center justify-center rounded-full bg-rose-600 text-white shadow group-hover:flex"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {error && <p className="text-xs text-rose-400">{error}</p>}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
              <div className="flex items-center gap-2">
                {pack.isOwner && (
                  <>
                    <input
                      ref={addItemsInputRef}
                      type="file"
                      multiple
                      accept="image/webp,image/png,image/gif,image/jpeg"
                      onChange={handleAddFiles}
                      className="hidden"
                    />
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() => addItemsInputRef.current?.click()}
                      data-testid="emoji-pack-add-items-btn"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Добавить файлы</span>
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void handleDeletePack()}
                      className="text-rose-400 hover:text-rose-300"
                      data-testid="emoji-pack-delete-btn"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                {(!pack.isOwner || !pack.isInstalled) && (
                  <Button
                    variant={pack.isInstalled ? "secondary" : "primary"}
                    disabled={busy}
                    onClick={() => void handleToggleInstall()}
                    data-testid="emoji-pack-install-btn"
                  >
                    {busy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : pack.isInstalled ? (
                      <Copy className="hidden" />
                    ) : null}
                    <span>{pack.isInstalled ? "Убрать из моих паков" : "Добавить пак"}</span>
                  </Button>
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="py-8 text-center text-xs text-rose-400">
            {error || "Пак эмодзи не найден"}
          </div>
        )}
      </div>
    </Modal>
  );
}
