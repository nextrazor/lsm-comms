import { resolveCidFromMap } from "@lsm/shared/client";

const DANGEROUS_TAGS = new Set([
  "script",
  "iframe",
  "object",
  "embed",
  "applet",
  "form",
  "base",
  "noscript",
  "link",
  "svg",
  "math",
]);

const isExternalUrl = (url: string) => /^(?:https?:)?\/\//i.test(url.trim());
const isSafeEmbeddedMedia = (url: string) =>
  /^(?:data:image\/(?:png|jpe?g|gif|webp|bmp|avif|x-icon)(?:;[^;,]+)?;base64,|blob:|cid:)/i.test(
    url.trim(),
  );

function isDangerousHref(url: string, isMedia = false): boolean {
  const cleaned = url.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
  if (!cleaned) return false;
  if (isMedia) {
    if (cleaned.startsWith("data:")) {
      return !/^data:image\/(png|jpe?g|gif|webp|bmp|avif|x-icon)(?:;[^;,]+)?;base64,/i.test(
        cleaned,
      );
    }
    if (cleaned.startsWith("cid:") || cleaned.startsWith("blob:")) return false;
    return !/^(?:https?:)?\/\//i.test(cleaned);
  }
  if (cleaned.startsWith("#")) return false;
  return !/^(?:https?:|mailto:|tel:)/i.test(cleaned);
}

const escFallback = (t: string) =>
  t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function stripCssUrls(css: string, allowExternal: boolean, onBlocked: () => void): string {
  return css.replace(/url\s*\(\s*([^)]+)\)/gi, (full, inner: string) => {
    const decoded = inner
      .trim()
      .replace(/^['"]|['"]$/g, "")
      .replace(/\\([0-9a-f]{1,6})\s?/gi, (_, hex: string) => {
        const cp = parseInt(hex, 16);
        return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
      });
    const compact = decoded.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
    if (compact.startsWith("javascript:") || compact.startsWith("vbscript:")) return "none";
    if (
      /^(?:data:image\/(png|jpe?g|gif|webp|bmp|avif|x-icon)(?:;[^;,]+)?;base64,|cid:|blob:)/i.test(
        decoded,
      )
    )
      return full;
    if (allowExternal && isExternalUrl(decoded)) return full;
    onBlocked();
    return "none";
  });
}

function isOutlookQuoteContainer(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (
    el.classList.contains("gmail_quote") ||
    el.classList.contains("yahoo_quoted") ||
    el.classList.contains("OutlookMessageHeader") ||
    el.id === "divRplyFwdMsg" ||
    el.id === "appendonsend" ||
    (tag === "blockquote" && el.getAttribute("type") === "cite")
  ) {
    return true;
  }
  if (tag === "div") {
    const style = (el.getAttribute("style") || "").toLowerCase();
    const text = (el.textContent || "").trim();
    const hasTopBorder = /border-top\s*:/.test(style);
    const hasQuoteHeader =
      /(?:^|\n)\s*(?:от|from)\s*:\s*.+/i.test(text) &&
      /(?:отправлено|дата|sent|date)\s*:/i.test(text);
    if (hasTopBorder && hasQuoteHeader) return true;
  }
  return false;
}

function parseTinyPx(raw: string | null): number | null {
  if (!raw) return null;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(raw);
  return m ? Number(m[1]) : null;
}

function isTrackingPixelImg(el: Element): boolean {
  const attrW = parseTinyPx(el.getAttribute("width"));
  const attrH = parseTinyPx(el.getAttribute("height"));
  if ((attrW !== null && attrW <= 2) || (attrH !== null && attrH <= 2)) return true;
  const style = (el.getAttribute("style") || "").toLowerCase();
  if (!style) return false;
  if (/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/.test(style)) return true;
  const styleW = /(?:^|;)\s*width\s*:\s*(\d+(?:\.\d+)?)px\b/.exec(style);
  const styleH = /(?:^|;)\s*height\s*:\s*(\d+(?:\.\d+)?)px\b/.exec(style);
  if ((styleW && Number(styleW[1]) <= 2) || (styleH && Number(styleH[1]) <= 2)) return true;
  return false;
}

export function sanitizeEmailHtml(
  rawHtml: string,
  allowExternalImages: boolean,
  collapseQuotes: boolean,
  adaptForDark = false,
  cidMap?: Record<string, string>,
) {
  let blockedExternalImages = 0;
  let hasQuotedBlock = false;
  const resolveCid = (raw: string): string | null => resolveCidFromMap(raw, cidMap);
  try {
    const doc = new DOMParser().parseFromString(rawHtml, "text/html");
    doc.querySelectorAll("meta").forEach((m) => {
      const he = m.getAttribute("http-equiv")?.toLowerCase();
      if (he === "refresh" || he === "content-security-policy") m.remove();
    });
    doc.querySelectorAll("style").forEach((s) => {
      let css = (s.textContent || "")
        .replace(/<\/style/gi, "<\\/style")
        .replace(/@import[^;]*;?/gi, "")
        .replace(/expression\s*\([^)]*\)/gi, "");
      css = stripCssUrls(css, allowExternalImages, () => {
        blockedExternalImages += 1;
      });
      s.textContent = css;
    });
    if (adaptForDark) {
      doc.body.removeAttribute("bgcolor");
      doc.body.removeAttribute("text");
    }

    for (const el of Array.from(doc.body.querySelectorAll("*"))) {
      if (!el.isConnected) continue;
      const tag = el.tagName.toLowerCase();
      if (DANGEROUS_TAGS.has(tag)) {
        el.remove();
        continue;
      }
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value;
        if (name.startsWith("on") || name === "srcdoc" || name === "formaction") {
          el.removeAttribute(attr.name);
          continue;
        }
        if (
          (name === "href" || name === "xlink:href" || name === "action") &&
          isDangerousHref(val, false)
        ) {
          el.removeAttribute(attr.name);
          continue;
        }
        if (name === "src" || name === "poster" || name === "background") {
          const cidResolved = resolveCid(val);
          if (cidResolved) {
            el.setAttribute(attr.name, cidResolved);
            continue;
          }
          if (isDangerousHref(val, true)) {
            el.removeAttribute(attr.name);
            continue;
          }
          if (
            (name === "background" || name === "poster") &&
            !allowExternalImages &&
            isExternalUrl(val)
          ) {
            blockedExternalImages += 1;
            el.removeAttribute(attr.name);
            continue;
          }
        }
        if (name === "srcset") {
          const candidates = val
            .split(",")
            .map((part) => part.trim())
            .filter(Boolean);
          const hasDangerous = candidates.some((part) =>
            isDangerousHref(part.split(/\s+/)[0] || "", true),
          );
          const hasExternal = candidates.some((part) => isExternalUrl(part.split(/\s+/)[0] || ""));
          if (hasDangerous || (!allowExternalImages && hasExternal)) {
            if (!allowExternalImages && hasExternal) blockedExternalImages += 1;
            el.removeAttribute(attr.name);
            continue;
          }
        }
        if (name === "style") {
          let nextStyle = val;
          if (cidMap && /url\s*\(\s*['"]?cid:/i.test(nextStyle)) {
            nextStyle = nextStyle.replace(
              /url\s*\(\s*(['"]?)(cid:[^'")\s]+)\1\s*\)/gi,
              (m, _q, cid) => {
                const r = resolveCid(cid);
                return r ? `url("${r}")` : m;
              },
            );
          }
          if (/url\s*\(/i.test(nextStyle)) {
            nextStyle = stripCssUrls(nextStyle, allowExternalImages, () => {
              blockedExternalImages += 1;
            });
          }
          if (nextStyle !== val) el.setAttribute("style", nextStyle);
        }
      }
      if (tag === "a" || tag === "area") {
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      }
      if (tag === "img") {
        const src = (el.getAttribute("src") || "").trim();
        if (src && !isSafeEmbeddedMedia(src) && (!allowExternalImages || !isExternalUrl(src))) {
          if (isExternalUrl(src)) blockedExternalImages += 1;
          if (isTrackingPixelImg(el)) {
            el.remove();
            continue;
          }
          const alt = (el.getAttribute("alt") || "Изображение скрыто").trim();
          const chip = doc.createElement("span");
          chip.className = "lsm-blocked-img";
          chip.setAttribute("data-blocked-src", src);
          const ico = doc.createElement("span");
          ico.className = "lsm-blocked-ico";
          ico.setAttribute("aria-hidden", "true");
          chip.appendChild(ico);
          chip.appendChild(doc.createTextNode(alt));
          el.replaceWith(chip);
          continue;
        }
      }
      if (isOutlookQuoteContainer(el)) {
        hasQuotedBlock = true;
        if (collapseQuotes) el.classList.add("lsm-quoted-hidden");
      }
    }
    const styles = Array.from(doc.head.querySelectorAll("style"))
      .map((s) => `<style>${s.textContent || ""}</style>`)
      .join("\n");
    return { html: `${styles}${doc.body.innerHTML}`, blockedExternalImages, hasQuotedBlock };
  } catch {
    return {
      html: `<pre style="white-space:pre-wrap;font-family:inherit;margin:0">${escFallback(rawHtml)}</pre>`,
      blockedExternalImages: 0,
      hasQuotedBlock: false,
    };
  }
}

export function buildIframeSrcDoc(
  sanitizedHtml: string,
  theme: "light" | "dark",
  allowExternalImages: boolean,
): string {
  const csp = `default-src 'none'; style-src 'unsafe-inline'; img-src ${allowExternalImages ? "data: cid: blob: https: http:" : "data: cid: blob:"}; font-src ${allowExternalImages ? "data: https: http:" : "data:"};`;
  const icoStroke = theme === "dark" ? "%2394a3b8" : "%2364748b";
  const blockedIcoCss = `.lsm-blocked-ico{display:inline-block;width:13px;height:13px;flex-shrink:0;background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${icoStroke}' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect width='18' height='18' x='3' y='3' rx='2' ry='2'/%3E%3Ccircle cx='9' cy='9' r='2'/%3E%3Cpath d='m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21'/%3E%3C/svg%3E") center/contain no-repeat}`;
  const themeCss =
    theme === "dark"
      ? `html,body{background-color:#131720;color:#e5e9f0;color-scheme:dark}:where(a){color:#60a5fa}:where(h1,h2,h3,h4,h5,h6){color:#f8fafc}:where(blockquote){border-left:3px solid #3b82f6;margin:10px 0;padding:6px 12px;color:#94a3b8;background:rgba(255,255,255,.03);border-radius:0 6px 6px 0}:where(hr){border:none;border-top:1px solid rgba(255,255,255,.12)}:where(pre,code){background:rgba(255,255,255,.06);color:#e2e8f0}.lsm-blocked-img{color:#cbd5e1;border-color:rgba(148,163,184,.35);background:rgba(148,163,184,.12)}`
      : `html,body{background-color:#ffffff;color:#1e293b;color-scheme:light}:where(a){color:#2563eb}:where(blockquote){border-left:3px solid #cbd5e1;margin:10px 0;padding:6px 12px;color:#475569;background:#f8fafc;border-radius:0 6px 6px 0}:where(hr){border:none;border-top:1px solid #e2e8f0}:where(pre,code){background:#f1f5f9;color:#0f172a}.lsm-blocked-img{color:#475569;border-color:#cbd5e1;background:#f8fafc}`;
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"/><meta http-equiv="Content-Security-Policy" content="${csp}"/><meta name="viewport" content="width=device-width,initial-scale=1"/><style>*{box-sizing:border-box}html,body{margin:0;padding:0;height:auto;font-family:"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;font-size:14px;line-height:1.6;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;overflow-wrap:break-word;word-wrap:break-word;overflow-x:auto}body{padding:14px 18px;overflow-y:visible}:where(p){margin:0 0 10px 0}:where(p:last-child){margin-bottom:0}:where(ul,ol){margin:6px 0 10px 0;padding-left:20px}:where(li){margin:3px 0}img{max-width:100%;height:auto}.lsm-blocked-img{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border:1px dashed;border-radius:6px;font-size:12px;line-height:1.4;vertical-align:middle}${blockedIcoCss}:where(table){max-width:100%;border-collapse:collapse}:where(pre){white-space:pre-wrap;padding:10px 12px;border-radius:8px;font-size:12.5px}</style></head><body>${sanitizedHtml}<style>.lsm-quoted-hidden{display:none!important}${themeCss}</style></body></html>`;
}

export function splitPlainTextQuote(text: string): { main: string; quoted: string | null } {
  for (const re of [
    /\n-{2,}\s*(?:Исходное сообщение|Original Message|Пересылаемое сообщение|Forwarded message)[\s\S]*$/i,
    /\n(?:From|От):\s+.+\n(?:Sent|Date|Отправлено|Дата):\s+[\s\S]*$/i,
    /\nOn .+ wrote:\s*\n[\s\S]*$/i,
    /\n\d{1,2}[./-]\d{1,2}[./-]\d{2,4}.+написал\(а\):[\s\S]*$/i,
  ]) {
    const m = re.exec(text);
    if (m && m.index > 0)
      return { main: text.slice(0, m.index).trimEnd(), quoted: text.slice(m.index).trimStart() };
  }
  return { main: text, quoted: null };
}

const EDITOR_ALLOWED_TAGS = new Set([
  "p",
  "div",
  "br",
  "span",
  "b",
  "strong",
  "i",
  "em",
  "u",
  "s",
  "strike",
  "ul",
  "ol",
  "li",
  "blockquote",
  "h1",
  "h2",
  "h3",
  "h4",
  "a",
  "img",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "pre",
  "code",
  "hr",
]);

const EDITOR_SAFE_STYLE_PROPS = new Set([
  "color",
  "background-color",
  "text-align",
  "font-weight",
  "font-style",
  "font-size",
  "font-family",
  "line-height",
  "text-decoration",
  "border",
  "border-top",
  "border-right",
  "border-bottom",
  "border-left",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "border-collapse",
  "vertical-align",
  "display",
  "object-fit",
  "width",
  "min-width",
  "max-width",
  "height",
  "max-height",
  "border-radius",
]);

const LEGACY_FONT_SIZE_MAP: Record<string, string> = {
  "1": "11px",
  "2": "12px",
  "3": "14px",
  "4": "16px",
  "5": "18px",
  "6": "22px",
  "7": "26px",
};

function filterEditorStyle(raw: string): string {
  const safe: string[] = [];
  for (const decl of raw.split(";")) {
    const colon = decl.indexOf(":");
    if (colon <= 0) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1).trim();
    if (
      !EDITOR_SAFE_STYLE_PROPS.has(prop) ||
      !val ||
      /(?:url\s*\(|expression\s*\(|javascript:|behavior:|@import)/i.test(val)
    ) {
      continue;
    }
    safe.push(`${prop}:${val}`);
  }
  return safe.join(";");
}

/** Strict allowlist HTML sanitizer safe for mounting directly in host-DOM contentEditable. */
export function sanitizeEditorHtml(rawHtml: string, allowExternalImages = false): string {
  if (!rawHtml.trim()) return "";
  try {
    const doc = new DOMParser().parseFromString(rawHtml, "text/html");
    const walk = (parent: Node) => {
      for (const node of Array.from(parent.childNodes)) {
        if (node.nodeType === Node.COMMENT_NODE) {
          node.remove();
          continue;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const el = node as Element;
        const tag = el.tagName.toLowerCase();
        if (
          DANGEROUS_TAGS.has(tag) ||
          tag === "style" ||
          tag === "svg" ||
          tag === "math" ||
          tag === "template"
        ) {
          el.remove();
          continue;
        }
        walk(el);
        if (tag === "font") {
          const span = doc.createElement("span");
          const parts: string[] = [];
          const col = el.getAttribute("color")?.trim();
          if (col && /^(?:#[0-9a-f]{3,6}|rgb\(\s*\d+,\s*\d+,\s*\d+\s*\)|[a-z]{3,20})$/i.test(col)) {
            parts.push(`color:${col}`);
          }
          const sz = el.getAttribute("size")?.trim();
          if (sz && LEGACY_FONT_SIZE_MAP[sz]) parts.push(`font-size:${LEGACY_FONT_SIZE_MAP[sz]}`);
          const existing = filterEditorStyle(el.getAttribute("style") || "");
          if (existing) parts.push(existing);
          if (parts.length > 0) span.setAttribute("style", parts.join(";"));
          while (el.firstChild) span.appendChild(el.firstChild);
          el.replaceWith(span);
          continue;
        }
        if (!EDITOR_ALLOWED_TAGS.has(tag)) {
          while (el.firstChild) parent.insertBefore(el.firstChild, el);
          el.remove();
          continue;
        }
        const legacyAlign = el.getAttribute("align")?.trim().toLowerCase();
        if (legacyAlign && ["left", "center", "right", "justify"].includes(legacyAlign)) {
          const curStyle = el.getAttribute("style") || "";
          if (!/text-align\s*:/i.test(curStyle)) {
            el.setAttribute("style", `${curStyle ? `${curStyle};` : ""}text-align:${legacyAlign}`);
          }
        }
        for (const attr of Array.from(el.attributes)) {
          const name = attr.name.toLowerCase();
          const val = attr.value;
          if (name === "style") {
            const cleaned = filterEditorStyle(val);
            if (cleaned) el.setAttribute("style", cleaned);
            else el.removeAttribute("style");
          } else if (tag === "a" && name === "href" && !isDangerousHref(val, false)) {
            el.setAttribute("href", val);
          } else if (tag === "img" && name === "src") {
            if (isDangerousHref(val, true) || (!allowExternalImages && isExternalUrl(val))) {
              el.removeAttribute("src");
            }
          } else if (tag === "img" && name === "alt") {
            el.setAttribute("alt", val.slice(0, 200));
          } else if (
            tag === "img" &&
            (name === "width" || name === "height") &&
            /^\d{1,4}(?:px|%)?$/i.test(val.trim())
          ) {
            el.setAttribute(name, val.trim());
          } else if (
            (tag === "table" || tag === "td" || tag === "th") &&
            (name === "border" ||
              name === "cellpadding" ||
              name === "cellspacing" ||
              name === "colspan" ||
              name === "rowspan" ||
              name === "valign" ||
              name === "width" ||
              name === "height")
          ) {
            el.setAttribute(name, val);
          } else if (
            tag === "div" &&
            ((name === "data-lsm-signature" && val === "1") ||
              (name === "data-lsm-sig-id" && val.length <= 80) ||
              (name === "class" && val.trim() === "lsm-sig"))
          ) {
            el.setAttribute(name, val.trim());
          } else if (tag === "blockquote" && name === "type" && val === "cite") {
            el.setAttribute("type", "cite");
          } else {
            el.removeAttribute(attr.name);
          }
        }
        if (tag === "a" && el.getAttribute("href")) {
          el.setAttribute("target", "_blank");
          el.setAttribute("rel", "noopener noreferrer");
        }
        if (tag === "img" && !el.getAttribute("src")) el.remove();
      }
    };
    walk(doc.body);
    return doc.body.innerHTML;
  } catch {
    return escFallback(rawHtml).replace(/\n/g, "<br/>");
  }
}
