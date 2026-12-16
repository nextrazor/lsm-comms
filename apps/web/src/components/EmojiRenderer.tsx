import {
  buildAuthAssetUrl,
  CHAT_INLINE_EMOJI_PX,
  type EmojiToken,
  getCustomEmojiAssetPath,
  getFluentEmojiAssetUrl,
  splitTextWithEmojis,
} from "@lsm/shared/client";
import { Fragment, memo, useState } from "react";

/** Window event asking the workspace to open the opt-in Emoji Pack preview/install modal. */
export const OPEN_EMOJI_PACK_EVENT = "lsm:open-emoji-pack";

export interface OpenEmojiPackEventDetail {
  slug?: string;
  itemId?: string;
}

export function dispatchOpenEmojiPack(detail: OpenEmojiPackEventDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<OpenEmojiPackEventDetail>(OPEN_EMOJI_PACK_EVENT, { detail }),
  );
}

let cachedAuthToken = "";

export function setEmojiRendererAuthToken(token: string): void {
  cachedAuthToken = token;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export interface EmojiGlyphProps {
  emoji: string;
  size?: number;
  /** Play animated Fluent WebP when available (respects prefers-reduced-motion). */
  animated?: boolean;
  /** Render static 3D WebP at rest and switch to animated WebP on hover (ideal for pickers). */
  animateOnHover?: boolean;
  className?: string;
}

export const EmojiGlyph = memo(function EmojiGlyph({
  emoji,
  size = CHAT_INLINE_EMOJI_PX,
  animated = true,
  animateOnHover = false,
  className = "",
}: EmojiGlyphProps) {
  const [hovered, setHovered] = useState(false);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const wantAnimated = !prefersReducedMotion() && (animateOnHover ? hovered : animated);
  const asset = getFluentEmojiAssetUrl(emoji, { animated: wantAnimated });

  if (!asset || failedSrc === asset.url) {
    return (
      <span
        style={{ fontSize: `${Math.round(size * 0.85)}px`, lineHeight: 1 }}
        className={`inline-block align-middle select-text ${className}`}
      >
        {emoji}
      </span>
    );
  }

  return (
    <img
      src={asset.url}
      alt={emoji}
      width={size}
      height={size}
      draggable={false}
      loading="lazy"
      decoding="async"
      onMouseEnter={animateOnHover ? () => setHovered(true) : undefined}
      onMouseLeave={animateOnHover ? () => setHovered(false) : undefined}
      onError={() => setFailedSrc(asset.url)}
      data-emoji-fluent="1"
      data-emoji-animated={asset.animated ? "1" : "0"}
      style={{ width: `${size}px`, height: `${size}px` }}
      className={`inline-block shrink-0 align-[-0.22em] object-contain select-none ${className}`}
    />
  );
});

export interface CustomEmojiGlyphProps {
  id: string;
  fallback: string;
  token?: string;
  size?: number;
  clickable?: boolean;
  className?: string;
}

export const CustomEmojiGlyph = memo(function CustomEmojiGlyph({
  id,
  fallback,
  token,
  size = CHAT_INLINE_EMOJI_PX,
  clickable = true,
  className = "",
}: CustomEmojiGlyphProps) {
  const [failed, setFailed] = useState(false);
  const effectiveToken = token || cachedAuthToken;
  const assetPath = getCustomEmojiAssetPath(id);
  const src = effectiveToken ? buildAuthAssetUrl("", assetPath, effectiveToken) : assetPath;

  const inner = failed ? (
    <EmojiGlyph emoji={fallback} size={size} animated={false} className={className} />
  ) : (
    <img
      src={src}
      alt={fallback}
      width={size}
      height={size}
      draggable={false}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      data-testid="custom-emoji-img"
      data-custom-emoji-id={id}
      style={{ width: `${size}px`, height: `${size}px` }}
      className={`inline-block shrink-0 align-[-0.22em] object-contain select-none ${className}`}
    />
  );

  if (!clickable) return inner;
  return (
    <button
      type="button"
      data-testid="custom-emoji-btn"
      title="Нажмите, чтобы посмотреть и добавить пак эмодзи"
      onClick={(e) => {
        e.stopPropagation();
        dispatchOpenEmojiPack({ itemId: id });
      }}
      className="inline-flex cursor-pointer items-center justify-center rounded-md align-[-0.22em] transition-transform hover:scale-110 focus:outline-none focus:ring-1 focus:ring-accent"
    >
      {inner}
    </button>
  );
});

function makeKeyer(prefix: string): (sig: string) => string {
  const seen = new Map<string, number>();
  return (sig: string) => {
    const n = (seen.get(sig) ?? 0) + 1;
    seen.set(sig, n);
    return `${prefix}-${sig}-${n}`;
  };
}

export function RichEmojiText({
  text,
  emojiSize = CHAT_INLINE_EMOJI_PX,
  animated = true,
}: {
  text: string;
  emojiSize?: number;
  animated?: boolean;
}) {
  const segments = splitTextWithEmojis(text);
  if (segments.length === 1 && segments[0]?.kind === "text") {
    return <>{text}</>;
  }
  const nextKey = makeKeyer("re");
  return (
    <>
      {segments.map((seg) =>
        seg.kind === "unicode" ? (
          <EmojiGlyph
            key={nextKey(`u:${seg.emoji}`)}
            emoji={seg.emoji}
            size={emojiSize}
            animated={animated}
          />
        ) : (
          <Fragment key={nextKey(`t:${seg.text.slice(0, 12)}`)}>{seg.text}</Fragment>
        ),
      )}
    </>
  );
}

export function JumboEmojiCluster({
  tokens,
  sizePx,
  token,
  isOutgoing,
}: {
  tokens: EmojiToken[];
  sizePx: number;
  token: string;
  isOutgoing: boolean;
}) {
  const nextKey = makeKeyer("je");
  return (
    <div
      data-testid="jumbo-emoji-message"
      data-emoji-count={tokens.length}
      data-emoji-size={sizePx}
      className={`flex flex-wrap items-center gap-1.5 ${isOutgoing ? "justify-end" : "justify-start"}`}
    >
      {tokens.map((tok) =>
        tok.kind === "unicode" ? (
          <EmojiGlyph
            key={nextKey(`u:${tok.emoji}`)}
            emoji={tok.emoji}
            size={sizePx}
            animated
            className="drop-shadow-md"
          />
        ) : (
          <CustomEmojiGlyph
            key={nextKey(`c:${tok.id}`)}
            id={tok.id}
            fallback={tok.fallback}
            token={token}
            size={sizePx}
            className="drop-shadow-md"
          />
        ),
      )}
    </div>
  );
}
