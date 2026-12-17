import { randomBytes } from "node:crypto";
import type { ExchangeMailMessageDTO } from "@lsm/shared";

export async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  const cap = Math.max(1, Math.min(limit, items.length || 1));
  let idx = 0;
  const workers = Array.from({ length: cap }, async () => {
    while (idx < items.length) {
      const cur = items[idx++]!;
      await fn(cur);
    }
  });
  await Promise.all(workers);
}

export function parseMailSearchQuery(raw: string) {
  const freeTerms: string[] = [];
  const fromTerms: string[] = [];
  const toTerms: string[] = [];
  const subjectTerms: string[] = [];
  const filenameTerms: string[] = [];
  const categoryTerms: string[] = [];
  let beforeDate: Date | null = null;
  let afterDate: Date | null = null;
  let requireAttachment = false;
  let requireUnread = false;
  let requireFlagged = false;

  const tokenRe = /([a-z]+:"[^"]*"|"[^"]+"|\S+)/gi;
  const unquote = (s: string) => s.replace(/^"(.*)"$/, "$1").trim();

  for (const match of raw.trim().matchAll(tokenRe)) {
    const tok = match[0] ?? "";
    const low = tok.toLowerCase();
    if (low.startsWith("from:") && tok.length > 5) fromTerms.push(unquote(tok.slice(5)));
    else if (low.startsWith("to:") && tok.length > 3) toTerms.push(unquote(tok.slice(3)));
    else if (low.startsWith("subject:") && tok.length > 8) subjectTerms.push(unquote(tok.slice(8)));
    else if (low.startsWith("filename:") && tok.length > 9)
      filenameTerms.push(unquote(tok.slice(9)));
    else if (low.startsWith("category:") && tok.length > 9)
      categoryTerms.push(unquote(tok.slice(9)));
    else if (low.startsWith("tag:") && tok.length > 4) categoryTerms.push(unquote(tok.slice(4)));
    else if (low.startsWith("before:")) {
      const val = unquote(tok.slice(7));
      if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
        const d = new Date(`${val}T23:59:59.999Z`);
        if (!Number.isNaN(d.getTime())) beforeDate = d;
      }
    } else if (low.startsWith("after:")) {
      const val = unquote(tok.slice(6));
      if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
        const d = new Date(`${val}T00:00:00.000Z`);
        if (!Number.isNaN(d.getTime())) afterDate = d;
      }
    } else if (low === "has:attachment" || low === "has:attachments") requireAttachment = true;
    else if (low === "is:unread") requireUnread = true;
    else if (low === "is:flagged") requireFlagged = true;
    else if (tok) freeTerms.push(unquote(tok));
  }
  return {
    freeText: freeTerms.join(" ").trim(),
    freeTokens: freeTerms.filter(Boolean).slice(0, 12),
    fromTerms: fromTerms.filter(Boolean),
    toTerms: toTerms.filter(Boolean),
    subjectTerms: subjectTerms.filter(Boolean),
    filenameTerms: filenameTerms.filter(Boolean),
    categoryTerms: categoryTerms.filter(Boolean),
    beforeDate,
    afterDate,
    requireAttachment,
    requireUnread,
    requireFlagged,
  };
}

export function detectSafeInlineMime(
  buf: Buffer,
  declaredMime?: string,
  fileName?: string,
): string | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "image/png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (buf.length >= 6 && buf.subarray(0, 4).toString("ascii") === "GIF8") {
    return "image/gif";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) {
    return "image/bmp";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(4, 8).toString("ascii") === "ftyp" &&
    (buf.subarray(8, 12).toString("ascii") === "avif" ||
      buf.subarray(8, 12).toString("ascii") === "avis")
  ) {
    return "image/avif";
  }
  if (buf.length >= 4 && buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) {
    return "image/x-icon";
  }
  const lowMime = (declaredMime || "").split(";")[0]!.trim().toLowerCase();
  const isPdfDeclared =
    lowMime === "application/pdf" || Boolean(fileName && /\.pdf$/i.test(fileName.trim()));
  if (isPdfDeclared && buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-") {
    return "application/pdf";
  }
  return null;
}

const WINDOWS_TO_IANA_TZ: Record<string, string> = {
  "russian standard time": "Europe/Moscow",
  utc: "UTC",
  "gmt standard time": "Europe/London",
  "w. europe standard time": "Europe/Berlin",
  "central european standard time": "Europe/Warsaw",
  "eastern standard time": "America/New_York",
  "pacific standard time": "America/Los_Angeles",
  "ekaterinburg standard time": "Asia/Yekaterinburg",
  "n. central asia standard time": "Asia/Novosibirsk",
  "vladivostok standard time": "Asia/Vladivostok",
  "china standard time": "Asia/Shanghai",
  "tokyo standard time": "Asia/Tokyo",
};

export function parseIcsDateWithTzid(val: string | null, tzid: string | null): string | null {
  if (!val) return null;
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/.exec(val.trim());
  if (!m) return val;
  const [, y, mo, d, hh = "00", mm = "00", ss = "00", z] = m;
  const baseIso = `${y}-${mo}-${d}T${hh}:${mm}:${ss}`;
  if (z === "Z" || !tzid) {
    const dt = new Date(`${baseIso}${z ? "Z" : "Z"}`);
    return Number.isFinite(dt.getTime()) ? dt.toISOString() : val;
  }
  const cleanTz = tzid.replace(/^"|"$/g, "").trim();
  const iana = WINDOWS_TO_IANA_TZ[cleanTz.toLowerCase()] || cleanTz;
  try {
    const utcGuess = new Date(`${baseIso}Z`);
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: iana,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(utcGuess);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const zonedAsUtc = Date.UTC(
      get("year"),
      get("month") - 1,
      get("day"),
      get("hour") % 24,
      get("minute"),
      get("second"),
    );
    const offsetMs = zonedAsUtc - utcGuess.getTime();
    return new Date(utcGuess.getTime() - offsetMs).toISOString();
  } catch {
    const dt = new Date(`${baseIso}Z`);
    return Number.isFinite(dt.getTime()) ? dt.toISOString() : val;
  }
}

const stripCrlf = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

function encodeRfc2047(text: string): string {
  const clean = stripCrlf(text);
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

function formatRfc5322Address(a: { name?: string | null; email?: string | null }): string {
  const email = stripCrlf(a.email || "").replace(/[<>]/g, "");
  if (!email) return "";
  const name = stripCrlf(a.name || "");
  if (!name || name === email) return email;
  if (/^[\x20-\x7e]*$/.test(name)) return `"${name.replace(/["\\]/g, "")}" <${email}>`;
  return `${encodeRfc2047(name)} <${email}>`;
}

export function buildRfc5322Eml(
  dto: ExchangeMailMessageDTO,
  downloadedAttachments: Array<{ name: string; contentType: string; contentBytes: Buffer }>,
): string {
  const baseHeaders = [
    `Date: ${new Date(dto.receivedAt).toUTCString()}`,
    `From: ${formatRfc5322Address({ name: dto.fromName, email: dto.fromEmail })}`,
    `To: ${dto.toRecipients.map(formatRfc5322Address).filter(Boolean).join(", ")}`,
    ...(dto.ccRecipients.length > 0
      ? [`Cc: ${dto.ccRecipients.map(formatRfc5322Address).filter(Boolean).join(", ")}`]
      : []),
    `Subject: ${encodeRfc2047(dto.subject || "(Без темы)")}`,
    ...(dto.internetMessageId ? [`Message-ID: ${stripCrlf(dto.internetMessageId)}`] : []),
    ...(dto.inReplyTo ? [`In-Reply-To: ${stripCrlf(dto.inReplyTo)}`] : []),
    "MIME-Version: 1.0",
  ];
  const bodyContentType = dto.bodyHtml
    ? 'Content-Type: text/html; charset="UTF-8"'
    : 'Content-Type: text/plain; charset="UTF-8"';
  const bodyB64 = Buffer.from(dto.bodyHtml || dto.bodyText || dto.bodyPreview || "", "utf8")
    .toString("base64")
    .replace(/.{1,76}/g, "$&\r\n");

  if (downloadedAttachments.length === 0) {
    return `${[...baseHeaders, bodyContentType, "Content-Transfer-Encoding: base64"].join("\r\n")}\r\n\r\n${bodyB64}`;
  }

  const boundary = `----=_LSM_${randomBytes(12).toString("hex")}`;
  const parts: string[] = [
    [bodyContentType, "Content-Transfer-Encoding: base64", "", bodyB64].join("\r\n"),
  ];
  for (const att of downloadedAttachments) {
    const safeName = stripCrlf(att.name || "attachment").replace(/["\\]/g, "_");
    const safeMime = stripCrlf(att.contentType || "application/octet-stream").split(";")[0]!;
    const attB64 = att.contentBytes.toString("base64").replace(/.{1,76}/g, "$&\r\n");
    parts.push(
      [
        `Content-Type: ${safeMime}; name="${encodeRfc2047(safeName)}"`,
        "Content-Transfer-Encoding: base64",
        `Content-Disposition: attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`,
        "",
        attB64,
      ].join("\r\n"),
    );
  }
  return `${[...baseHeaders, `Content-Type: multipart/mixed; boundary="${boundary}"`].join(
    "\r\n",
  )}\r\n\r\n--${boundary}\r\n${parts.join(`\r\n--${boundary}\r\n`)}\r\n--${boundary}--\r\n`;
}
