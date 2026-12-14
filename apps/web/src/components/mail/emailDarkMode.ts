export interface RgbColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export const DARK_CANVAS_RGB: RgbColor = { r: 19, g: 23, b: 32, a: 1 }; // #131720
export const DARK_CARD_RGB: RgbColor = { r: 27, g: 33, b: 48, a: 1 }; // #1b2130
export const DARK_CARD_ALT_RGB: RgbColor = { r: 34, g: 41, b: 58, a: 1 }; // #22293a
const DARK_TEXT_RGB: RgbColor = { r: 229, g: 233, b: 240, a: 1 }; // #e5e9f0
const LIGHT_TEXT_RGB: RgbColor = { r: 17, g: 24, b: 39, a: 1 }; // #111827

const WCAG_MIDPOINT_LUMINANCE = 0.1791;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function parseCssColor(raw: string | null | undefined): RgbColor | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s || s === "none" || s === "initial" || s === "inherit" || s === "unset") return null;
  if (s === "transparent") return { r: 0, g: 0, b: 0, a: 0 };

  if (s.startsWith("#")) {
    const hex = s.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0]! + hex[0]!, 16);
      const g = parseInt(hex[1]! + hex[1]!, 16);
      const b = parseInt(hex[2]! + hex[2]!, 16);
      const a = hex.length === 4 ? parseInt(hex[3]! + hex[3]!, 16) / 255 : 1;
      if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return null;
      return { r, g, b, a };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return null;
      return { r, g, b, a };
    }
    return null;
  }

  const m =
    /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/.exec(
      s,
    );
  if (!m) return null;
  const r = clamp(Math.round(Number(m[1])), 0, 255);
  const g = clamp(Math.round(Number(m[2])), 0, 255);
  const b = clamp(Math.round(Number(m[3])), 0, 255);
  let a = 1;
  if (m[4] !== undefined) {
    a = Number(m[4]);
    if (m[5] === "%") a /= 100;
    a = clamp(a, 0, 1);
  }
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return null;
  return { r, g, b, a };
}

export function formatCssColor(c: RgbColor): string {
  const r = clamp(Math.round(c.r), 0, 255);
  const g = clamp(Math.round(c.g), 0, 255);
  const b = clamp(Math.round(c.b), 0, 255);
  if (c.a >= 0.999) return `rgb(${r}, ${g}, ${b})`;
  return `rgba(${r}, ${g}, ${b}, ${Number(clamp(c.a, 0, 1).toFixed(3))})`;
}

export function compositeOver(fg: RgbColor, bg: RgbColor): RgbColor {
  const a = clamp(fg.a, 0, 1);
  if (a >= 0.999) return { r: fg.r, g: fg.g, b: fg.b, a: 1 };
  if (a <= 0.001) return { r: bg.r, g: bg.g, b: bg.b, a: 1 };
  return {
    r: Math.round(fg.r * a + bg.r * (1 - a)),
    g: Math.round(fg.g * a + bg.g * (1 - a)),
    b: Math.round(fg.b * a + bg.b * (1 - a)),
    a: 1,
  };
}

export function relativeLuminance(rgb: RgbColor): number {
  const lin = (channel: number) => {
    const s = clamp(channel, 0, 255) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b);
}

export function contrastRatio(a: RgbColor, b: RgbColor): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

export function rgbToHsl(rgb: RgbColor): { h: number; s: number; l: number } {
  const r = clamp(rgb.r, 0, 255) / 255;
  const g = clamp(rgb.g, 0, 255) / 255;
  const b = clamp(rgb.b, 0, 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: h * 60, s, l };
}

export function hslToRgb(h: number, s: number, l: number, a = 1): RgbColor {
  const hh = ((h % 360) + 360) % 360;
  const ss = clamp(s, 0, 1);
  const ll = clamp(l, 0, 1);
  const c = (1 - Math.abs(2 * ll - 1)) * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = ll - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hh < 60) [r1, g1, b1] = [c, x, 0];
  else if (hh < 120) [r1, g1, b1] = [x, c, 0];
  else if (hh < 180) [r1, g1, b1] = [0, c, x];
  else if (hh < 240) [r1, g1, b1] = [0, x, c];
  else if (hh < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
    a,
  };
}

/**
 * Maps neutral light paper/card backgrounds to dark-mode surfaces while preserving
 * brand/accent colored surfaces (e.g. lime CTA buttons, blue badges, yellow alerts).
 */
export function mapBackgroundForDarkMode(bg: RgbColor, isElevatedCard: boolean): RgbColor | null {
  if (bg.a <= 0.05) return null;
  const lum = relativeLuminance(bg);
  if (lum < 0.58) return null;
  const { s } = rgbToHsl(bg);
  const isNeutralLight = s <= 0.18 || (lum >= 0.86 && s <= 0.35);
  if (!isNeutralLight) return null;

  let target: RgbColor;
  if (isElevatedCard) {
    target = lum >= 0.85 ? DARK_CARD_RGB : DARK_CARD_ALT_RGB;
  } else if (lum >= 0.92) {
    target = DARK_CANVAS_RGB;
  } else {
    target = DARK_CARD_RGB;
  }
  return { r: target.r, g: target.g, b: target.b, a: bg.a };
}

/**
 * Guarantees WCAG contrast for text foreground against its actual effective background.
 * Returns null if the existing color already meets minContrast.
 */
export function ensureReadableTextColor(
  fg: RgbColor,
  effectiveBg: RgbColor,
  minContrast = 4.5,
): RgbColor | null {
  const effectiveFg = compositeOver(fg, effectiveBg);
  if (contrastRatio(effectiveFg, effectiveBg) >= minContrast) return null;

  const bgLum = relativeLuminance(effectiveBg);
  const { h, s, l } = rgbToHsl(effectiveFg);
  const darkBg = bgLum < WCAG_MIDPOINT_LUMINANCE;

  if (s < 0.18) {
    if (darkBg) {
      return contrastRatio(DARK_TEXT_RGB, effectiveBg) >= minContrast
        ? DARK_TEXT_RGB
        : { r: 248, g: 250, b: 252, a: 1 };
    }
    return LIGHT_TEXT_RGB;
  }

  const targetS = darkBg ? Math.min(s, 0.88) : Math.min(s, 0.9);
  if (darkBg) {
    let lo = Math.max(l, 0.35);
    let hi = 0.97;
    let best = hslToRgb(h, targetS, hi);
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      const cand = hslToRgb(h, targetS, mid);
      if (contrastRatio(cand, effectiveBg) >= minContrast) {
        best = cand;
        hi = mid;
      } else {
        lo = mid;
      }
    }
    return contrastRatio(best, effectiveBg) >= minContrast
      ? best
      : { r: 248, g: 250, b: 252, a: 1 };
  }

  let lo = 0.05;
  let hi = Math.min(l, 0.55);
  let best = hslToRgb(h, targetS, lo);
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    const cand = hslToRgb(h, targetS, mid);
    if (contrastRatio(cand, effectiveBg) >= minContrast) {
      best = cand;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return contrastRatio(best, effectiveBg) >= minContrast ? best : LIGHT_TEXT_RGB;
}

const SKIP_TAGS = new Set([
  "style",
  "script",
  "head",
  "meta",
  "title",
  "br",
  "hr",
  "img",
  "picture",
  "source",
  "colgroup",
  "col",
]);

function hasDirectVisibleText(el: Element): boolean {
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === 3 && (node.nodeValue || "").trim().length > 0) {
      return true;
    }
  }
  return false;
}

function hasVisibleBorder(cs: CSSStyleDeclaration): boolean {
  return (
    (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== "none") ||
    (parseFloat(cs.borderRightWidth) > 0 && cs.borderRightStyle !== "none") ||
    (parseFloat(cs.borderBottomWidth) > 0 && cs.borderBottomStyle !== "none") ||
    (parseFloat(cs.borderLeftWidth) > 0 && cs.borderLeftStyle !== "none")
  );
}

const BORDER_SIDES: Array<{
  width: "borderTopWidth" | "borderRightWidth" | "borderBottomWidth" | "borderLeftWidth";
  style: "borderTopStyle" | "borderRightStyle" | "borderBottomStyle" | "borderLeftStyle";
  color: "borderTopColor" | "borderRightColor" | "borderBottomColor" | "borderLeftColor";
  cssProp: string;
}> = [
  {
    width: "borderTopWidth",
    style: "borderTopStyle",
    color: "borderTopColor",
    cssProp: "border-top-color",
  },
  {
    width: "borderRightWidth",
    style: "borderRightStyle",
    color: "borderRightColor",
    cssProp: "border-right-color",
  },
  {
    width: "borderBottomWidth",
    style: "borderBottomStyle",
    color: "borderBottomColor",
    cssProp: "border-bottom-color",
  },
  {
    width: "borderLeftWidth",
    style: "borderLeftStyle",
    color: "borderLeftColor",
    cssProp: "border-left-color",
  },
];

/**
 * Adapts a rendered email iframe Document to dark mode using computed styles.
 * Guarantees every visible text node meets WCAG AA contrast against its real
 * effective background while preserving brand colors, accents, and layout.
 */
export function adaptEmailDocumentForDarkMode(doc: Document): void {
  const win = doc.defaultView;
  if (!win || !doc.body) return;
  if (doc.documentElement.getAttribute("data-lsm-dark-adapted") === "1") return;
  doc.documentElement.setAttribute("data-lsm-dark-adapted", "1");

  doc.documentElement.style.setProperty(
    "background-color",
    formatCssColor(DARK_CANVAS_RGB),
    "important",
  );
  doc.body.style.setProperty("background-color", formatCssColor(DARK_CANVAS_RGB), "important");
  doc.body.style.setProperty("color", formatCssColor(DARK_TEXT_RGB), "important");

  const walk = (el: HTMLElement, parentBg: RgbColor) => {
    const tag = el.tagName.toLowerCase();
    if (SKIP_TAGS.has(tag)) return;

    const cs = win.getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return;

    let effectiveBg = parentBg;
    const isBlockedChip = el.classList.contains("lsm-blocked-img");
    const hasBgImage = cs.backgroundImage && cs.backgroundImage !== "none";
    const ownBg = parseCssColor(cs.backgroundColor);

    if (isBlockedChip) {
      if (relativeLuminance(parentBg) >= WCAG_MIDPOINT_LUMINANCE) {
        el.style.setProperty("color", "#1e293b", "important");
        el.style.setProperty("border-color", "rgba(15, 23, 42, 0.35)", "important");
        el.style.setProperty("background-color", "rgba(255, 255, 255, 0.6)", "important");
      }
      return;
    }

    if (!hasBgImage && ownBg && ownBg.a > 0.05) {
      const hasRadius =
        parseFloat(cs.borderTopLeftRadius) > 0 ||
        parseFloat(cs.borderTopRightRadius) > 0 ||
        parseFloat(cs.borderBottomLeftRadius) > 0 ||
        parseFloat(cs.borderBottomRightRadius) > 0;
      const isElevatedCard = hasRadius || hasVisibleBorder(cs);
      const mapped = mapBackgroundForDarkMode(ownBg, isElevatedCard);
      if (mapped) {
        el.style.setProperty("background-color", formatCssColor(mapped), "important");
        effectiveBg = compositeOver(mapped, parentBg);
      } else {
        effectiveBg = compositeOver(ownBg, parentBg);
      }
    } else if (hasBgImage && ownBg && ownBg.a > 0.05) {
      effectiveBg = compositeOver(ownBg, parentBg);
    }

    if (relativeLuminance(effectiveBg) < WCAG_MIDPOINT_LUMINANCE) {
      for (const side of BORDER_SIDES) {
        if (parseFloat(cs[side.width]) <= 0 || cs[side.style] === "none") continue;
        const bc = parseCssColor(cs[side.color]);
        if (!bc || bc.a <= 0.05) continue;
        const { s } = rgbToHsl(bc);
        if (s < 0.18 && relativeLuminance(bc) > 0.72) {
          el.style.setProperty(side.cssProp, "rgba(255, 255, 255, 0.14)", "important");
        }
      }
    }

    if (hasDirectVisibleText(el) || tag === "a") {
      const fg = parseCssColor(cs.color);
      if (fg) {
        const adjusted = ensureReadableTextColor(fg, effectiveBg, 4.5);
        if (adjusted) {
          el.style.setProperty("color", formatCssColor(adjusted), "important");
        }
      }
    }

    for (const child of Array.from(el.children)) {
      if (child instanceof win.HTMLElement || (child as HTMLElement).style) {
        walk(child as HTMLElement, effectiveBg);
      }
    }
  };

  for (const child of Array.from(doc.body.children)) {
    if (child instanceof win.HTMLElement || (child as HTMLElement).style) {
      walk(child as HTMLElement, DARK_CANVAS_RGB);
    }
  }
}
