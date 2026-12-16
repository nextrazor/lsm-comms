import {
  buildAuthAssetUrl,
  extractMediaLibraryItemId,
  type MediaLibraryItemDTO,
  type MediaLibraryKind,
} from "@lsm/shared/client";
import { BookmarkCheck, BookmarkPlus, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../../api";
import { Button, Modal } from "../ui/Primitives";
import { resolveMediaSrc } from "./chatUtils";

export const OPEN_MEDIA_LIBRARY_ITEM_EVENT = "lsm:open-media-library-item";
export const MEDIA_LIBRARY_CHANGED_EVENT = "lsm:media-library-changed";

let mediaLibraryVersion = 0;

export interface OpenMediaLibraryItemDetail {
  itemId: string;
  kind?: MediaLibraryKind;
  url?: string;
  title?: string;
}

export function getMediaLibraryVersion(): number {
  return mediaLibraryVersion;
}

export function dispatchOpenMediaLibraryItem(detail: OpenMediaLibraryItemDetail): void {
  if (typeof window === "undefined" || !detail.itemId) return;
  window.dispatchEvent(
    new CustomEvent<OpenMediaLibraryItemDetail>(OPEN_MEDIA_LIBRARY_ITEM_EVENT, { detail }),
  );
}

export function dispatchMediaLibraryChanged(): void {
  mediaLibraryVersion += 1;
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(MEDIA_LIBRARY_CHANGED_EVENT));
}

export interface MediaLibraryItemModalProps {
  token: string;
  target: OpenMediaLibraryItemDetail;
  onClose: () => void;
}

export function MediaLibraryItemModal({ token, target, onClose }: MediaLibraryItemModalProps) {
  const [item, setItem] = useState<MediaLibraryItemDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void api
      .getMediaLibraryItemMeta(token, target.itemId)
      .then((res) => {
        if (active) setItem(res.item);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Не удалось загрузить информацию о медиа");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [target.itemId, token]);

  const kind: MediaLibraryKind = item?.kind ?? target.kind ?? "gif";
  const isGif = kind === "gif";
  const previewUrl = item?.url ?? target.url ?? `/api/v1/media-library/${target.itemId}`;
  const displayTitle = item?.title ?? target.title ?? (isGif ? "GIF" : "Стикер");

  const handleToggleSave = async () => {
    if (!item) return;
    setBusy(true);
    setError(null);
    try {
      if (item.isSaved) {
        await api.unsaveMediaLibraryItem(token, item.id);
        setItem({ ...item, isSaved: false });
      } else {
        const res = await api.saveMediaLibraryItem(token, item.id);
        setItem(res.item);
      }
      dispatchMediaLibraryChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось обновить коллекцию");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} disabled={busy} title={displayTitle} size="sm">
      <div className="space-y-4" data-testid="media-library-item-modal">
        <div className="flex items-center justify-center overflow-hidden rounded-2xl border border-line bg-surface-subtle p-4">
          <img
            src={buildAuthAssetUrl("", previewUrl, token)}
            alt={displayTitle}
            className={
              isGif
                ? "max-h-64 max-w-full rounded-xl object-contain"
                : "h-44 w-44 object-contain drop-shadow-md"
            }
          />
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-2 text-xs text-fg-muted">
            <Loader2 className="h-4 w-4 animate-spin text-accent" />
            Загрузка...
          </div>
        ) : item ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-muted">
              <span>{isGif ? "GIF-анимация" : "Стикер"}</span>
              {item.createdByName && <span>Автор: {item.createdByName}</span>}
            </div>
            <p className="text-xs text-fg-dim">
              {isGif
                ? "Загруженные GIF видны только автору и тем, кто добавил их себе из чата."
                : "Загруженные стикеры видны только автору и тем, кто добавил их себе из чата."}
            </p>
            {error && <p className="text-xs text-rose-400">{error}</p>}
            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <Button variant="ghost" onClick={onClose} disabled={busy}>
                Закрыть
              </Button>
              <Button
                variant={item.isSaved ? "secondary" : "primary"}
                disabled={busy}
                onClick={() => void handleToggleSave()}
                data-testid="media-library-save-toggle-btn"
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : item.isSaved ? (
                  <BookmarkCheck className="h-4 w-4" />
                ) : (
                  <BookmarkPlus className="h-4 w-4" />
                )}
                <span>
                  {item.isSaved
                    ? isGif
                      ? "Убрать из моих GIF"
                      : "Убрать из моих стикеров"
                    : isGif
                      ? "Добавить GIF себе"
                      : "Добавить стикер себе"}
                </span>
              </Button>
            </div>
          </>
        ) : (
          <p className="py-2 text-center text-xs text-rose-400">
            {error || "Элемент медиабиблиотеки не найден"}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** Renders a chat sticker or GIF; user-uploaded items open the opt-in save modal on click. */
export function ChatLibraryMediaFigure({
  kind,
  url,
  title,
  token,
  onMediaLoad,
}: {
  kind: MediaLibraryKind;
  url: string;
  title?: string;
  token: string;
  onMediaLoad?: () => void;
}) {
  const itemId = extractMediaLibraryItemId(url);
  const src = resolveMediaSrc(url, token);
  const isGif = kind === "gif";
  const img = (
    <img
      src={src}
      alt={title || (isGif ? "GIF" : "Стикер")}
      loading="lazy"
      decoding="async"
      onLoad={onMediaLoad}
      className={
        isGif ? "max-h-52 rounded-xl object-cover" : "h-36 w-36 object-contain drop-shadow-md"
      }
      data-testid={isGif ? "chat-gif-img" : "chat-sticker-img"}
    />
  );
  const badge = isGif ? (
    <span className="absolute left-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-slate-100 backdrop-blur-xs">
      GIF
    </span>
  ) : null;

  if (!itemId) {
    return isGif ? (
      <div className="relative inline-block overflow-hidden rounded-xl">
        {img}
        {badge}
      </div>
    ) : (
      img
    );
  }
  return (
    <button
      type="button"
      data-testid={isGif ? "chat-gif-save-trigger" : "chat-sticker-save-trigger"}
      title={isGif ? "Нажмите, чтобы добавить GIF себе" : "Нажмите, чтобы добавить стикер себе"}
      onClick={(e) => {
        e.stopPropagation();
        dispatchOpenMediaLibraryItem({ itemId, kind, url, title });
      }}
      className={
        isGif
          ? "relative inline-block cursor-pointer overflow-hidden rounded-xl text-left transition-transform hover:scale-[1.01] focus:outline-none focus:ring-2 focus:ring-accent"
          : "cursor-pointer rounded-2xl transition-transform hover:scale-[1.03] focus:outline-none focus:ring-2 focus:ring-accent"
      }
    >
      {img}
      {badge}
    </button>
  );
}
