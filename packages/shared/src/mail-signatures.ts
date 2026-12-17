import type {
  ExchangeMailAttachmentDTO,
  ExchangeMailSettingsDTO,
  MailSignatureDTO,
  SendExchangeMailAttachmentInput,
} from "./mail-types.js";

export interface CorporateSignatureTemplateInput {
  logoDataUrl?: string | null;
  logoWidth?: number;
  showTopDivider?: boolean;
  greeting?: string;
  fullName: string;
  jobTitle?: string;
  department?: string;
  email?: string;
  phoneLabel?: string;
  phone?: string;
  extraLine?: string;
}

const LEGACY_SIG_ID = "default-signature";

const escAttr = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const escText = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const nlToBr = (s: string): string => escText(s).replace(/\r\n?/g, "\n").replace(/\n/g, "<br/>");

/** Normalize raw mail settings into a list of signatures, migrating legacy single-signature fields. */
export function getNormalizedMailSignatures(
  settings: Pick<
    ExchangeMailSettingsDTO,
    "signatures" | "signatureText" | "signatureIsHtml" | "signatureEnabled"
  >,
): MailSignatureDTO[] {
  if (Array.isArray(settings.signatures) && settings.signatures.length > 0) {
    return settings.signatures
      .filter((s) => Boolean(s && typeof s.id === "string" && s.id.trim()))
      .map((s) => ({
        id: s.id.trim(),
        name: s.name.trim() || "Подпись",
        html: s.html ?? "",
        isHtml: Boolean(s.isHtml),
      }));
  }
  const legacyText = (settings.signatureText ?? "").trim();
  if (!legacyText) return [];
  return [
    {
      id: LEGACY_SIG_ID,
      name: "Основная подпись",
      html: settings.signatureText,
      isHtml: Boolean(settings.signatureIsHtml),
    },
  ];
}

/** Resolve which signature should be auto-inserted for the given compose mode. */
export function resolveDefaultMailSignature(
  settings: ExchangeMailSettingsDTO,
  mode: "new" | "reply" | "reply_all" | "forward" = "new",
): MailSignatureDTO | null {
  if (!settings.signatureEnabled) return null;
  const list = getNormalizedMailSignatures(settings);
  if (list.length === 0) return null;

  const explicitId =
    mode === "new" ? settings.defaultNewSignatureId : settings.defaultReplySignatureId;
  if (explicitId === null) return null;
  if (typeof explicitId === "string" && explicitId.trim()) {
    const found = list.find((s) => s.id === explicitId);
    if (found?.html.trim()) return found;
  }
  // Fallback: if defaultReplySignatureId is undefined, use defaultNewSignatureId or first non-empty
  if (mode !== "new" && settings.defaultNewSignatureId) {
    const fallbackNew = list.find((s) => s.id === settings.defaultNewSignatureId);
    if (fallbackNew?.html.trim()) return fallbackNew;
  }
  return list.find((s) => s.html.trim()) ?? null;
}

/** Keep legacy signatureText/signatureIsHtml fields synced with multi-signature list. */
export function syncLegacyMailSignatureFields(
  settings: ExchangeMailSettingsDTO,
): ExchangeMailSettingsDTO {
  const list = getNormalizedMailSignatures(settings);
  if (list.length === 0) {
    return {
      ...settings,
      signatures: [],
      defaultNewSignatureId: null,
      defaultReplySignatureId: null,
      signatureText: "",
      signatureIsHtml: false,
    };
  }
  const primary =
    (settings.defaultNewSignatureId
      ? list.find((s) => s.id === settings.defaultNewSignatureId)
      : undefined) ?? list[0]!;
  return {
    ...settings,
    signatures: list,
    defaultNewSignatureId:
      settings.defaultNewSignatureId === undefined ? primary.id : settings.defaultNewSignatureId,
    defaultReplySignatureId:
      settings.defaultReplySignatureId === undefined
        ? (settings.defaultNewSignatureId ?? primary.id)
        : settings.defaultReplySignatureId,
    signatureText: primary.html,
    signatureIsHtml: primary.isHtml,
  };
}

/** Build an email-client-proof corporate HTML signature (table layout with optional logo & top divider). */
export function buildCorporateSignatureHtml(input: CorporateSignatureTemplateInput): string {
  const logoSrc = input.logoDataUrl?.trim() || "";
  const isSafeLogo =
    /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif);base64,/i.test(logoSrc) ||
    /^https?:\/\//i.test(logoSrc);
  const logoWidth = Math.max(40, Math.min(200, Math.round(input.logoWidth ?? 80)));
  const showDivider = input.showTopDivider !== false;

  const lines: string[] = [];
  if (input.greeting?.trim()) {
    lines.push(`<div style="margin:0;line-height:1.4;">${escText(input.greeting.trim())}</div>`);
  }
  if (input.fullName.trim()) {
    lines.push(
      `<div style="margin:0;line-height:1.4;font-weight:700;"><b>${escText(input.fullName.trim())}</b></div>`,
    );
  }
  if (input.jobTitle?.trim()) {
    lines.push(`<div style="margin:0;line-height:1.4;">${escText(input.jobTitle.trim())}</div>`);
  }
  if (input.department?.trim()) {
    lines.push(
      `<div style="margin-top:8px;line-height:1.4;">${escText(input.department.trim())}</div>`,
    );
  }
  if (input.email?.trim()) {
    const cleanEmail = input.email.trim();
    lines.push(
      `<div style="margin:0;line-height:1.4;"><a href="mailto:${escAttr(cleanEmail)}" style="color:#2563eb;text-decoration:underline;">${escText(cleanEmail)}</a></div>`,
    );
  }
  if (input.phone?.trim()) {
    const rawPhone = input.phone.trim();
    const telHref = rawPhone.replace(/[^\d+]/g, "");
    const prefix = input.phoneLabel?.trim() ? `${escText(input.phoneLabel.trim())} ` : "";
    const phoneHtml = telHref
      ? `<a href="tel:${escAttr(telHref)}" style="color:#2563eb;text-decoration:underline;">${escText(rawPhone)}</a>`
      : escText(rawPhone);
    lines.push(`<div style="margin:0;line-height:1.4;">${prefix}${phoneHtml}</div>`);
  }
  if (input.extraLine?.trim()) {
    const extra = input.extraLine.trim();
    const isUrl = /^https?:\/\/\S+$/i.test(extra);
    lines.push(
      `<div style="margin-top:4px;line-height:1.4;">${
        isUrl
          ? `<a href="${escAttr(extra)}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:underline;">${escText(extra)}</a>`
          : nlToBr(extra)
      }</div>`,
    );
  }

  const textBlock = lines.join("");
  const tableStyle = showDivider
    ? "border-collapse:collapse;border-top:2px solid #94a3b8;margin-top:8px;padding-top:10px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.4;"
    : "border-collapse:collapse;margin-top:8px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.4;";

  if (isSafeLogo) {
    return `<table cellpadding="0" cellspacing="0" border="0" style="${tableStyle}"><tbody><tr><td valign="top" style="vertical-align:top;padding-top:10px;padding-right:14px;width:${logoWidth + 14}px;"><img src="${escAttr(logoSrc)}" alt="Логотип" width="${logoWidth}" style="display:block;width:${logoWidth}px;max-width:${logoWidth}px;height:auto;border:0;" /></td><td valign="top" style="vertical-align:top;padding-top:10px;">${textBlock}</td></tr></tbody></table>`;
  }
  return `<table cellpadding="0" cellspacing="0" border="0" style="${tableStyle}"><tbody><tr><td valign="top" style="vertical-align:top;padding-top:10px;">${textBlock}</td></tr></tbody></table>`;
}

/** Convert an HTML or plain signature to clean plain text. */
export function signatureToPlainText(sig: Pick<MailSignatureDTO, "html" | "isHtml">): string {
  const raw = sig.html ?? "";
  if (!sig.isHtml) return raw.trim();
  return raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Render a MailSignatureDTO into a marked HTML wrapper div (`data-lsm-signature="1"`). */
export function renderSignatureHtmlBlock(
  sig: MailSignatureDTO,
  sanitizeHtml: (raw: string, allowExternalImages: boolean) => string,
): string {
  const inner = sig.isHtml
    ? sanitizeHtml(sig.html.trim(), true)
    : `<div>--<br/>${nlToBr(sig.html.trim())}</div>`;
  return `<div data-lsm-signature="1" data-lsm-sig-id="${escAttr(sig.id)}" class="lsm-sig">${inner}</div>`;
}

const HTML_SIG_MARKER_RE =
  /(?:<br\s*\/?>\s*)*<div\b[^>]*data-lsm-signature=["']1["'][^>]*>[\s\S]*$/i;

/** Strip trailing marked signature block from HTML body. */
export function stripSignatureFromHtmlBody(html: string): string {
  const idx = html.search(/<div\b[^>]*data-lsm-signature=["']1["'][^>]*>/i);
  if (idx < 0) return html;
  return html
    .slice(0, idx)
    .replace(/(?:<br\s*\/?>|\s)+$/i, "")
    .trim();
}

/** Insert, replace, or remove a marked signature block in an HTML compose body. */
export function applySignatureToHtmlBody(
  currentHtml: string,
  sig: MailSignatureDTO | null,
  sanitizeHtml: (raw: string, allowExternalImages: boolean) => string,
): string {
  const base = stripSignatureFromHtmlBody(currentHtml.replace(HTML_SIG_MARKER_RE, ""));
  if (!sig?.html.trim()) return base;
  const block = renderSignatureHtmlBlock(sig, sanitizeHtml);
  const head = base.trim() ? base : "<div><br/></div>";
  return `${head}<br/>${block}`;
}

/** Strip trailing `--\n...` signature block from plain text body. */
export function stripSignatureFromPlainBody(text: string): string {
  return text.replace(/\n{1,2}--\n[\s\S]*$/, "").trimEnd();
}

/** Insert, replace, or remove a `--\n...` signature block in a plain text compose body. */
export function applySignatureToPlainBody(
  currentPlain: string,
  sig: MailSignatureDTO | null,
): string {
  const base = stripSignatureFromPlainBody(currentPlain);
  if (!sig?.html.trim()) return base;
  const plainSig = signatureToPlainText(sig);
  if (!plainSig) return base;
  return base ? `${base}\n\n--\n${plainSig}` : `\n\n--\n${plainSig}`;
}

/** Extract the currently active signature ID from an HTML compose body (if marked). */
export function detectSignatureIdInHtml(html: string): string | null {
  const m = /<div\b[^>]*data-lsm-signature=["']1["'][^>]*data-lsm-sig-id=["']([^"']+)["']/i.exec(
    html,
  );
  if (m?.[1]) return m[1];
  const m2 = /<div\b[^>]*data-lsm-sig-id=["']([^"']+)["'][^>]*data-lsm-signature=["']1["']/i.exec(
    html,
  );
  return m2?.[1] ?? null;
}

// --- Inline CID Normalization & Matching (SSOT for API, Web, Mobile) ---

export function normalizeCidKey(raw: string): string {
  let cleaned = raw.trim();
  if (/^cid:/i.test(cleaned)) cleaned = cleaned.slice(4);
  cleaned = cleaned.replace(/^<|>$/g, "").trim();
  try {
    if (cleaned.includes("%")) cleaned = decodeURIComponent(cleaned);
  } catch {
    /* keep raw string when malformed percent sequence */
  }
  return cleaned.replace(/^<|>$/g, "").trim().toLowerCase();
}

/** Return all normalized lookup keys that a given attachment can satisfy for `cid:` links. */
export function getAttachmentCidLookupKeys(
  att: Pick<ExchangeMailAttachmentDTO, "contentId" | "name" | "contentType">,
): string[] {
  const keys = new Set<string>();
  const add = (val: string | null | undefined) => {
    if (!val) return;
    const norm = normalizeCidKey(val);
    if (!norm) return;
    keys.add(norm);
    const atIdx = norm.indexOf("@");
    if (atIdx > 0) keys.add(norm.slice(0, atIdx));
  };
  add(att.contentId);
  const ct = (att.contentType || "").toLowerCase();
  const isImageLike =
    ct.startsWith("image/") ||
    ct === "application/octet-stream" ||
    /\.(?:png|jpe?g|gif|webp|bmp|avif|ico)$/i.test(att.name || "");
  if (isImageLike && att.name) {
    add(att.name);
  }
  return Array.from(keys);
}

/** Extract all normalized `cid:` references from an HTML email body. */
export function extractCidReferencesFromHtml(html: string): string[] {
  if (!html || !/cid:/i.test(html)) return [];
  const refs = new Set<string>();
  const attrRe = /\b(?:src|background|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  for (const m of html.matchAll(attrRe)) {
    const val = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    if (/^cid:/i.test(val)) {
      const k = normalizeCidKey(val);
      if (k) refs.add(k);
    }
  }
  const cssRe = /url\(\s*['"]?(cid:[^'")\s]+)['"]?\s*\)/gi;
  for (const m of html.matchAll(cssRe)) {
    if (m[1]) {
      const k = normalizeCidKey(m[1]);
      if (k) refs.add(k);
    }
  }
  return Array.from(refs);
}

/** Resolve a raw `cid:` attribute value against a cidMap with exact, decoded, and local-part fallback. */
export function resolveCidFromMap(
  rawCid: string,
  cidMap: Record<string, string> | undefined,
): string | null {
  if (!cidMap || !/^cid:/i.test(rawCid.trim())) return null;
  const rawLower = rawCid.trim().slice(4).replace(/^<|>$/g, "").trim().toLowerCase();
  if (rawLower && cidMap[rawLower]) return cidMap[rawLower]!;
  const norm = normalizeCidKey(rawCid);
  if (norm && cidMap[norm]) return cidMap[norm]!;
  const atIdx = norm.indexOf("@");
  if (atIdx > 0) {
    const local = norm.slice(0, atIdx);
    if (cidMap[local]) return cidMap[local]!;
  }
  return null;
}

/** Select all attachments that should be fetched to resolve `cid:` references in `bodyHtml`. */
export function selectCidInlineAttachments(
  attachments: ExchangeMailAttachmentDTO[],
  bodyHtml: string | null | undefined,
): ExchangeMailAttachmentDTO[] {
  if (attachments.length === 0) return [];
  const refs = bodyHtml ? extractCidReferencesFromHtml(bodyHtml) : [];
  const refSet = new Set(refs);
  const refLocalSet = new Set(
    refs.map((r) => {
      const idx = r.indexOf("@");
      return idx > 0 ? r.slice(0, idx) : r;
    }),
  );
  return attachments.filter((att) => {
    if (att.contentId?.trim()) return true;
    if (refs.length === 0) return false;
    const keys = getAttachmentCidLookupKeys(att);
    return keys.some((k) => refSet.has(k) || refLocalSet.has(k));
  });
}

/** Sanitize an EWS attachmentId into a flat, safe cache filename token (no `/` or special chars). */
export function toSafeAttachmentCacheKey(attachmentId: string): string {
  let hash = 2166136261;
  for (let i = 0; i < attachmentId.length; i += 1) {
    hash ^= attachmentId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, "0");
  const tail = attachmentId.replace(/[^a-zA-Z0-9_-]/g, "").slice(-16);
  return `${hex}-${tail || "att"}`;
}

/** Extract base64 `data:image/...` src attributes into inline `cid:` attachments, deduplicating payloads. */
export function extractClientInlineImages(html: string): {
  html: string;
  inlineAttachments: SendExchangeMailAttachmentInput[];
} {
  const inlineAttachments: SendExchangeMailAttachmentInput[] = [];
  const cidByPayload = new Map<string, string>();
  let idx = 0;
  const rewritten = html.replace(
    /src=(["'])data:(image\/(?:png|jpe?g|gif|webp|bmp|avif));base64,([A-Za-z0-9+/=\r\n]+)\1/gi,
    (_m, q: string, mime: string, b64: string) => {
      const cleanB64 = b64.replace(/\s+/g, "");
      const normMime = mime.toLowerCase() === "image/jpg" ? "image/jpeg" : mime.toLowerCase();
      const dedupeKey = `${normMime}:${cleanB64}`;
      const existingCid = cidByPayload.get(dedupeKey);
      if (existingCid) return `src=${q}cid:${existingCid}${q}`;
      idx += 1;
      const ext = normMime.split("/")[1]?.replace("jpeg", "jpg") || "png";
      const contentId = `lsm-inline-${Date.now()}-${idx}@lsm.local`;
      cidByPayload.set(dedupeKey, contentId);
      inlineAttachments.push({
        name: `inline-${idx}.${ext}`,
        contentType: normMime,
        contentBase64: cleanB64,
        isInline: true,
        contentId,
      });
      return `src=${q}cid:${contentId}${q}`;
    },
  );
  return { html: rewritten, inlineAttachments };
}
