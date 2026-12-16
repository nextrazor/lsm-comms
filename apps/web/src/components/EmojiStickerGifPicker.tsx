import { buildAuthAssetUrl, type MediaLibraryItemDTO } from "@lsm/shared/client";
import type { EmojiCategoryId } from "@lsm/shared/emoji-catalog";
import { Film, Loader2, Search, Smile, Sticker, Upload, X } from "lucide-react";
import { type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import {
  CustomEmojiPacksDock,
  CustomEmojiPackView,
  useMyEmojiPacks,
} from "./chat/CustomEmojiPacksSection";
import {
  dispatchMediaLibraryChanged,
  getMediaLibraryVersion,
  MEDIA_LIBRARY_CHANGED_EVENT,
} from "./chat/MediaLibraryItemModal";
import { EmojiCatalogBody } from "./FullEmojiPicker";

export interface EmojiStickerGifPickerProps {
  open: boolean;
  onClose: () => void;
  token: string;
  isEmployee?: boolean;
  onSelectEmoji: (emoji: string) => void;
  onSelectSticker: (item: MediaLibraryItemDTO) => void;
  onSelectGif: (item: MediaLibraryItemDTO) => void;
  loadMediaLibrary: () => Promise<{ stickers: MediaLibraryItemDTO[]; gifs: MediaLibraryItemDTO[] }>;
  onUploadMedia?: (
    kind: "sticker" | "gif",
    title: string,
    file: File,
  ) => Promise<MediaLibraryItemDTO>;
}

type PickerTab = "emoji" | "stickers" | "gifs";

const buildMediaUrl = (url: string, token: string) =>
  url.startsWith("/api/") && token ? buildAuthAssetUrl("", url, token) : url;

export function EmojiStickerGifPicker({
  open,
  onClose,
  token,
  isEmployee = false,
  onSelectEmoji,
  onSelectSticker,
  onSelectGif,
  loadMediaLibrary,
  onUploadMedia,
}: EmojiStickerGifPickerProps) {
  const [activeTab, setActiveTab] = useState<PickerTab>("emoji");
  const [activeEmojiCat, setActiveEmojiCat] = useState<"recent" | EmojiCategoryId>(
    "smileys-emotion",
  );
  const [activeEmojiPackId, setActiveEmojiPackId] = useState<string | null>(null);
  const { packs: myEmojiPacks, loading: loadingEmojiPacks } = useMyEmojiPacks(
    token,
    open && activeTab === "emoji",
  );
  const selectedCustomPack = useMemo(
    () =>
      activeEmojiPackId ? (myEmojiPacks.find((p) => p.id === activeEmojiPackId) ?? null) : null,
    [activeEmojiPackId, myEmojiPacks],
  );
  const [search, setSearch] = useState("");
  const [stickers, setStickers] = useState<MediaLibraryItemDTO[]>([]);
  const [gifs, setGifs] = useState<MediaLibraryItemDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadedVersionRef = useRef<number>(-1);

  const fetchLibrary = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await loadMediaLibrary();
      setStickers(data.stickers);
      setGifs(data.gifs);
      loadedVersionRef.current = getMediaLibraryVersion();
      setLoadedOnce(true);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Не удалось загрузить медиатеку");
    } finally {
      setLoading(false);
    }
  }, [loadMediaLibrary]);

  useEffect(() => {
    if (!open) return;
    if (!loadedOnce || loadedVersionRef.current !== getMediaLibraryVersion()) {
      void fetchLibrary();
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onChanged = () => {
      if (loadedVersionRef.current !== getMediaLibraryVersion()) {
        void fetchLibrary();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(MEDIA_LIBRARY_CHANGED_EVENT, onChanged);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(MEDIA_LIBRARY_CHANGED_EVENT, onChanged);
    };
  }, [open, loadedOnce, fetchLibrary, onClose]);

  const query = search.trim().toLowerCase();
  const filterMedia = useCallback(
    (items: MediaLibraryItemDTO[]) =>
      !query
        ? items
        : items.filter(
            (i) =>
              i.title.toLowerCase().includes(query) ||
              i.packName.toLowerCase().includes(query) ||
              i.id.toLowerCase().includes(query),
          ),
    [query],
  );
  const filteredStickers = useMemo(() => filterMedia(stickers), [stickers, filterMedia]);
  const filteredGifs = useMemo(() => filterMedia(gifs), [gifs, filterMedia]);

  if (!open) return null;

  const canUpload = Boolean(isEmployee && onUploadMedia && activeTab !== "emoji");
  const uploadKind: "sticker" | "gif" = activeTab === "gifs" ? "gif" : "sticker";

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !onUploadMedia) return;
    const title =
      file.name.replace(/\.[^.]+$/, "").trim() || (uploadKind === "gif" ? "GIF" : "Стикер");
    setUploading(true);
    setUploadError(null);
    try {
      const created = await onUploadMedia(uploadKind, title.slice(0, 60), file);
      if (created.kind === "sticker") setStickers((p) => [created, ...p]);
      else setGifs((p) => [created, ...p]);
      dispatchMediaLibraryChanged();
      loadedVersionRef.current = getMediaLibraryVersion();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Ошибка загрузки файла");
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveSaved = async (item: MediaLibraryItemDTO) => {
    if (item.isBuiltIn || removingId) return;
    setRemovingId(item.id);
    setUploadError(null);
    try {
      await api.unsaveMediaLibraryItem(token, item.id);
      if (item.kind === "sticker") setStickers((p) => p.filter((x) => x.id !== item.id));
      else setGifs((p) => p.filter((x) => x.id !== item.id));
      dispatchMediaLibraryChanged();
      loadedVersionRef.current = getMediaLibraryVersion();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Не удалось убрать элемент");
    } finally {
      setRemovingId(null);
    }
  };

  const tabs: Array<{ id: PickerTab; label: string; testId: string; icon: typeof Smile }> = [
    { id: "emoji", label: "Эмодзи", testId: "picker-tab-emoji", icon: Smile },
    { id: "stickers", label: "Стикеры", testId: "picker-tab-stickers", icon: Sticker },
    { id: "gifs", label: "GIF", testId: "picker-tab-gifs", icon: Film },
  ];

  const renderMediaTab = (
    items: MediaLibraryItemDTO[],
    kind: "sticker" | "gif",
    emptyLabel: string,
    loadingLabel: string,
  ) => {
    if (loading) {
      return (
        <div className="flex h-72 items-center justify-center gap-2 text-xs text-fg-muted">
          <Loader2 className="h-4 w-4 animate-spin text-accent" />
          {loadingLabel}
        </div>
      );
    }
    if (loadError) {
      return (
        <div className="flex h-72 flex-col items-center justify-center gap-2 px-4 text-center">
          <p className="text-xs text-rose-400">{loadError}</p>
          <button
            type="button"
            onClick={() => void fetchLibrary()}
            className="rounded-lg bg-surface-elevated px-3 py-1 text-xs text-fg hover:bg-surface-hover"
          >
            Повторить
          </button>
        </div>
      );
    }
    if (items.length === 0) {
      return (
        <div className="flex h-72 items-center justify-center text-xs text-fg-dim">
          {emptyLabel}
        </div>
      );
    }
    return (
      <div className="flex flex-col">
        <div
          className={`grid gap-2 p-3 h-72 overflow-y-auto ${kind === "sticker" ? "grid-cols-4" : "grid-cols-2"}`}
        >
          {items.map((item) =>
            kind === "sticker" ? (
              <div key={item.id} className="group relative aspect-square">
                <button
                  type="button"
                  data-testid={`sticker-item-${item.id}`}
                  title={item.title}
                  onClick={() => onSelectSticker(item)}
                  className="flex h-full w-full items-center justify-center rounded-xl border border-line bg-surface-subtle p-1.5 transition-all hover:border-accent hover:bg-surface-hover active:scale-95"
                >
                  <img
                    src={buildMediaUrl(item.url, token)}
                    alt={item.title}
                    loading="lazy"
                    className="h-full w-full object-contain drop-shadow-sm transition-transform group-hover:scale-105"
                  />
                </button>
                {!item.isBuiltIn && (
                  <button
                    type="button"
                    disabled={removingId === item.id}
                    data-testid={`sticker-remove-${item.id}`}
                    title="Убрать из моих стикеров"
                    aria-label="Убрать из моих стикеров"
                    onClick={() => void handleRemoveSaved(item)}
                    className="absolute -right-1 -top-1 hidden h-5 w-5 items-center justify-center rounded-full border border-line bg-surface-elevated text-fg-muted shadow transition hover:bg-rose-600 hover:text-white group-hover:flex"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            ) : (
              <div key={item.id} className="group relative">
                <button
                  type="button"
                  data-testid={`gif-item-${item.id}`}
                  title={item.title}
                  onClick={() => onSelectGif(item)}
                  className="w-full overflow-hidden rounded-xl border border-line bg-surface-subtle text-left transition-all hover:border-accent active:scale-[0.98]"
                >
                  <div className="relative aspect-[4/3] w-full overflow-hidden bg-canvas">
                    <img
                      src={buildMediaUrl(item.url, token)}
                      alt={item.title}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform group-hover:scale-105"
                    />
                    <span className="absolute left-1.5 top-1.5 rounded border border-line bg-canvas/85 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-sky-400">
                      GIF
                    </span>
                  </div>
                  <div className="truncate bg-surface-subtle/90 px-2 py-1 text-[11px] font-medium text-fg-secondary">
                    {item.title}
                  </div>
                </button>
                {!item.isBuiltIn && (
                  <button
                    type="button"
                    disabled={removingId === item.id}
                    data-testid={`gif-remove-${item.id}`}
                    title="Убрать из моих GIF"
                    aria-label="Убрать из моих GIF"
                    onClick={() => void handleRemoveSaved(item)}
                    className="absolute right-1.5 top-1.5 hidden h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white shadow transition hover:bg-rose-600 group-hover:flex"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            ),
          )}
        </div>
        <div className="border-t border-line bg-surface-subtle px-3 py-1.5 text-[10px] text-fg-dim">
          {kind === "gif"
            ? "Загруженные и добавленные из чатов GIF видны только вам"
            : "Загруженные и добавленные из чатов стикеры видны только вам"}
        </div>
      </div>
    );
  };

  return (
    <div
      data-testid="media-picker-popover"
      role="dialog"
      aria-label="Выбор эмодзи, стикеров и GIF"
      className="flex w-[min(20rem,calc(100vw-1.5rem))] max-w-full flex-col overflow-hidden rounded-2xl border border-line-strong bg-surface/95 text-fg shadow-2xl backdrop-blur-md sm:w-96"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line bg-surface-subtle px-3 pb-2 pt-2.5">
        <div className="flex items-center gap-1" role="tablist">
          {tabs.map(({ id, label, testId, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              data-testid={testId}
              onClick={() => {
                setActiveTab(id);
                setUploadError(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                activeTab === id
                  ? "bg-accent text-white shadow-sm"
                  : "text-fg-muted hover:bg-surface-hover hover:text-fg"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть"
          className="rounded-lg p-1 text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex items-center gap-2 px-3 pb-1.5 pt-2.5">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-dim" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={activeTab === "emoji" ? "Поиск эмодзи..." : "Поиск..."}
            className="w-full rounded-lg border border-line bg-surface-elevated py-1.5 pl-8 pr-3 text-xs text-fg placeholder:text-fg-dim focus:border-accent focus:outline-none"
          />
        </div>
        {canUpload && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept={uploadKind === "gif" ? "image/gif" : "image/png,image/webp,image/jpeg"}
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              title={uploadKind === "gif" ? "Загрузить свой GIF" : "Загрузить свой стикер"}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-elevated px-2.5 py-1.5 text-xs font-medium text-fg-secondary transition-colors hover:bg-surface-hover disabled:opacity-50"
            >
              {uploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
              ) : (
                <Upload className="h-3.5 w-3.5 text-accent" />
              )}
              <span>Загрузить</span>
            </button>
          </>
        )}
      </div>

      {uploadError && (
        <div className="mx-3 mt-1 rounded-lg border border-rose-500/40 bg-rose-950/60 px-2.5 py-1.5 text-[11px] text-rose-300">
          {uploadError}
        </div>
      )}

      {activeTab === "emoji" ? (
        <>
          {selectedCustomPack ? (
            <CustomEmojiPackView
              pack={selectedCustomPack}
              token={token}
              query={search}
              onSelectCustomEmoji={onSelectEmoji}
            />
          ) : (
            <EmojiCatalogBody
              query={search}
              activeTab={activeEmojiCat}
              onTabChange={setActiveEmojiCat}
              onSelect={onSelectEmoji}
              showRecent={false}
              heightClass="h-72"
            />
          )}
          <CustomEmojiPacksDock
            token={token}
            packs={myEmojiPacks}
            loading={loadingEmojiPacks}
            activePackId={selectedCustomPack ? selectedCustomPack.id : null}
            onSelectPack={setActiveEmojiPackId}
          />
        </>
      ) : activeTab === "stickers" ? (
        renderMediaTab(filteredStickers, "sticker", "Стикеры не найдены", "Загрузка стикеров...")
      ) : (
        renderMediaTab(filteredGifs, "gif", "GIF не найдены", "Загрузка GIF...")
      )}
    </div>
  );
}
