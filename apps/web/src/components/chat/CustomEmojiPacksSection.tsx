import {
  buildAuthAssetUrl,
  type EmojiPackDTO,
  formatCustomEmojiToken,
  parseAppLink,
} from "@lsm/shared/client";
import { Link2, Loader2, Plus, Settings2, Smile } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { dispatchOpenEmojiPack } from "../EmojiRenderer";
import { EMOJI_PACKS_CHANGED_EVENT, EmojiPackModal } from "./EmojiPackModal";

export function useMyEmojiPacks(token: string, enabled: boolean) {
  const [packs, setPacks] = useState<EmojiPackDTO[]>([]);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await api.listMyEmojiPacks(token);
      setPacks(res.packs);
    } catch {
      /* ignore silent load errors */
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (!enabled || !token) return;
    void refresh();
  }, [enabled, token, refresh]);

  useEffect(() => {
    const onChanged = () => void refresh();
    window.addEventListener(EMOJI_PACKS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(EMOJI_PACKS_CHANGED_EVENT, onChanged);
  }, [refresh]);

  return { packs, loading, refresh };
}

export function CustomEmojiPackView({
  pack,
  token,
  query,
  onSelectCustomEmoji,
}: {
  pack: EmojiPackDTO;
  token: string;
  query: string;
  onSelectCustomEmoji: (tokenStr: string) => void;
}) {
  const q = query.trim().toLowerCase();
  const filtered = q
    ? pack.items.filter((i) => i.shortcode.toLowerCase().includes(q) || i.fallbackEmoji.includes(q))
    : pack.items;

  return (
    <div className="flex h-72 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5">
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold text-fg">{pack.title}</div>
          <div className="text-[10px] text-fg-muted">
            {pack.itemCount} эмодзи · {pack.isOwner ? "ваш пак" : pack.createdByName}
          </div>
        </div>
        <button
          type="button"
          data-testid="custom-pack-manage-btn"
          onClick={() => dispatchOpenEmojiPack({ slug: pack.slug })}
          title="Настройки и ссылка на пак"
          className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-subtle px-2 py-1 text-[11px] text-fg-secondary transition hover:bg-surface-hover hover:text-fg"
        >
          <Settings2 className="h-3 w-3" />
          <span>Пак</span>
        </button>
      </div>
      {filtered.length === 0 ? (
        <div className="flex flex-1 items-center justify-center text-xs text-fg-dim">
          {pack.items.length === 0 ? "В паке пока нет эмодзи" : "Ничего не найдено"}
        </div>
      ) : (
        <div className="grid flex-1 grid-cols-6 content-start gap-1.5 overflow-y-auto p-2.5">
          {filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`custom-emoji-picker-item-${item.id}`}
              title={`:${item.shortcode}:`}
              onClick={() =>
                onSelectCustomEmoji(formatCustomEmojiToken(item.id, item.fallbackEmoji))
              }
              className="flex aspect-square items-center justify-center rounded-xl p-1 transition-transform hover:scale-110 hover:bg-tint-strong active:scale-95"
            >
              <img
                src={buildAuthAssetUrl("", item.url, token)}
                alt={item.fallbackEmoji}
                loading="lazy"
                className="h-9 w-9 object-contain"
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function CustomEmojiPacksDock({
  token,
  packs,
  loading,
  activePackId,
  onSelectPack,
}: {
  token: string;
  packs: EmojiPackDTO[];
  loading: boolean;
  activePackId: string | null;
  onSelectPack: (packId: string | null) => void;
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [linkPromptOpen, setLinkPromptOpen] = useState(false);
  const [linkInput, setLinkInput] = useState("");

  const handleOpenByLink = () => {
    const raw = linkInput.trim();
    if (!raw) return;
    const parsed = parseAppLink(raw);
    const slug =
      parsed?.kind === "emoji_pack"
        ? parsed.slug
        : raw
            .replace(/^.*\/emoji-pack\//i, "")
            .replace(/[/?#].*$/, "")
            .trim();
    if (!slug) return;
    setLinkInput("");
    setLinkPromptOpen(false);
    dispatchOpenEmojiPack({ slug });
  };

  return (
    <>
      {linkPromptOpen && (
        <div className="flex items-center gap-1.5 border-t border-line bg-surface-subtle px-2.5 py-1.5">
          <input
            type="text"
            value={linkInput}
            onChange={(e) => setLinkInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleOpenByLink();
            }}
            placeholder="Вставьте ссылку или код пака..."
            data-testid="emoji-pack-link-input"
            className="flex-1 rounded-lg border border-line bg-surface px-2 py-1 text-xs text-fg placeholder:text-fg-dim focus:border-accent focus:outline-none"
          />
          <button
            type="button"
            onClick={handleOpenByLink}
            className="rounded-lg bg-accent px-2.5 py-1 text-[11px] font-medium text-white hover:opacity-90"
          >
            Открыть
          </button>
        </div>
      )}
      <div
        data-testid="custom-emoji-packs-dock"
        className="flex items-center gap-1 overflow-x-auto border-t border-line bg-surface-subtle px-2 py-1.5"
      >
        <button
          type="button"
          data-testid="emoji-pack-tab-standard"
          title="Стандартные эмодзи (Microsoft Fluent 3D)"
          onClick={() => onSelectPack(null)}
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
            activePackId === null
              ? "bg-accent text-white"
              : "text-fg-muted hover:bg-surface-hover hover:text-fg"
          }`}
        >
          <Smile className="h-4 w-4" />
        </button>

        {packs
          .filter((p) => p.isInstalled || p.isOwner)
          .map((p) => {
            const cover = p.items[0];
            return (
              <button
                key={p.id}
                type="button"
                data-testid={`emoji-pack-tab-${p.slug}`}
                title={p.title}
                onClick={() => onSelectPack(p.id)}
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
                  activePackId === p.id
                    ? "bg-accent-soft ring-1 ring-accent"
                    : "hover:bg-surface-hover"
                }`}
              >
                {cover ? (
                  <img
                    src={buildAuthAssetUrl("", cover.url, token)}
                    alt={p.title}
                    className="h-5 w-5 object-contain"
                  />
                ) : (
                  <span className="text-[11px] font-semibold text-fg-secondary">
                    {p.title.slice(0, 2).toUpperCase()}
                  </span>
                )}
              </button>
            );
          })}

        {loading && <Loader2 className="ml-1 h-3.5 w-3.5 shrink-0 animate-spin text-fg-dim" />}

        <div className="ml-auto flex shrink-0 items-center gap-1 pl-1">
          <button
            type="button"
            data-testid="emoji-pack-open-by-link-btn"
            title="Добавить пак по ссылке"
            onClick={() => setLinkPromptOpen((v) => !v)}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg"
          >
            <Link2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            data-testid="emoji-pack-create-btn"
            title="Загрузить свой пак эмодзи"
            onClick={() => setCreateOpen(true)}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent-soft text-accent transition-colors hover:bg-accent hover:text-white"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
      </div>

      {createOpen && (
        <EmojiPackModal token={token} mode="create" onClose={() => setCreateOpen(false)} />
      )}
    </>
  );
}
