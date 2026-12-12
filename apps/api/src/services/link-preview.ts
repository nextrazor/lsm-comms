import { extractUrlsFromText, type LinkPreviewDTO } from "@lsm/shared";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "../db/index.js";
import { messages } from "../db/schema.js";
import { env } from "../env.js";
import { getSocketServer } from "../realtime/socket.js";
import { hydrateMessages } from "../routes/conversations.js";
import { pinnedOutboundRequest, validateOutboundUrl } from "./url-guard.js";

const LINK_PREVIEW_TIMEOUT_MS = 3_000;
const LINK_PREVIEW_MAX_BYTES = 256 * 1024;
const MAX_PREVIEW_URLS = 2;
const MAX_REDIRECTS = 3;
const MAX_CONCURRENT_FETCHES = 6;

let activeFetches = 0;
const waitQueue: Array<() => void> = [];

async function withPreviewSemaphore<T>(fn: () => Promise<T>): Promise<T> {
  if (activeFetches >= MAX_CONCURRENT_FETCHES) {
    await new Promise<void>((resolve) => waitQueue.push(resolve));
  }
  activeFetches += 1;
  try {
    return await fn();
  } finally {
    activeFetches -= 1;
    waitQueue.shift()?.();
  }
}

const safeOrigin = (raw?: string) => {
  try {
    return raw ? new URL(raw).origin.toLowerCase() : null;
  } catch {
    return null;
  }
};

function isInternalOrSkippedUrl(rawUrl: string): boolean {
  let p: URL;
  try {
    p = new URL(rawUrl);
  } catch {
    return true;
  }
  const origin = p.origin.toLowerCase();
  const web = safeOrigin(env.WEB_URL);
  const api = safeOrigin(env.API_PUBLIC_URL);
  return (
    p.pathname.startsWith("/api/v1/attachments") ||
    (api !== null && origin === api) ||
    (web !== null && origin === web && p.pathname.startsWith("/api/")) ||
    origin === safeOrigin(env.S3_ENDPOINT) ||
    origin === safeOrigin(env.S3_PUBLIC_ENDPOINT)
  );
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d{1,6});/g, (_m, dec) => {
      const c = Number(dec);
      return Number.isInteger(c) && c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : "";
    })
    .replace(/&#x([0-9a-f]{1,6});/gi, (_m, hex) => {
      const c = parseInt(hex, 16);
      return Number.isInteger(c) && c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : "";
    });
}

function cleanTextField(raw: string | undefined, maxLen: number): string | null {
  if (!raw) return null;
  const decoded = decodeHtmlEntities(raw)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return !decoded ? null : decoded.length > maxLen ? `${decoded.slice(0, maxLen - 1)}…` : decoded;
}

async function parseHtmlPreview(html: string, finalUrl: string): Promise<LinkPreviewDTO | null> {
  const headEnd = html.search(/<\/head>/i);
  const headHtml = headEnd !== -1 ? html.slice(0, headEnd + 7) : html;
  const metaValues = new Map<string, string>();
  for (const tag of headHtml.match(/<meta\b[^>]*>/gi) ?? []) {
    const attrs: Record<string, string> = {};
    for (const m of tag.matchAll(/([a-zA-Z_:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g)) {
      attrs[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
    }
    const key = (attrs.property || attrs.name || "").trim().toLowerCase();
    const content = attrs.content?.trim();
    if (key && content && !metaValues.has(key)) metaValues.set(key, content);
  }

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(headHtml);
  const title = cleanTextField(
    metaValues.get("og:title") ?? metaValues.get("twitter:title") ?? titleMatch?.[1],
    200,
  );
  const description = cleanTextField(
    metaValues.get("og:description") ??
      metaValues.get("twitter:description") ??
      metaValues.get("description"),
    400,
  );
  const rawImage = metaValues.get("og:image") ?? metaValues.get("twitter:image");
  const siteName = cleanTextField(metaValues.get("og:site_name"), 100);

  let imageUrl: string | null = null;
  if (rawImage) {
    try {
      const resolved = new URL(decodeHtmlEntities(rawImage).trim(), finalUrl);
      if (resolved.protocol === "http:" || resolved.protocol === "https:") {
        const imgCheck = await validateOutboundUrl(resolved.toString(), {
          requireHttps: false,
          allowPrivateNetwork: false,
        });
        if (imgCheck.ok) imageUrl = imgCheck.url.toString();
      }
    } catch {
      imageUrl = null;
    }
  }
  if (!title && !description && !imageUrl) return null;
  let host = "";
  try {
    host = new URL(finalUrl).hostname;
  } catch {
    /* ignore */
  }
  return {
    url: finalUrl,
    title: title || siteName || host || finalUrl,
    ...(description ? { description } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(siteName ? { siteName } : {}),
  };
}

async function fetchSingleLinkPreview(targetUrl: string): Promise<LinkPreviewDTO | null> {
  try {
    const res = await withPreviewSemaphore(() =>
      pinnedOutboundRequest(targetUrl, {
        method: "GET",
        headers: {
          "user-agent": "LSM-Comms-LinkPreview/1.0 (+https://lsm.comms.local)",
          accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
        },
        requireHttps: false,
        allowPrivateNetwork: false,
        timeoutMs: LINK_PREVIEW_TIMEOUT_MS,
        maxRedirects: MAX_REDIRECTS,
        maxBytes: LINK_PREVIEW_MAX_BYTES,
        allowedContentTypes: ["text/html", "application/xhtml+xml"],
        stopAtHeadClose: true,
      }),
    );
    if (!res.ok) return null;
    const preview = await parseHtmlPreview(res.bodyText, res.finalUrl);
    return preview ? { ...preview, url: targetUrl } : null;
  } catch {
    return null;
  }
}

export function extractPreviewCandidateUrls(content: string): string[] {
  const candidates: string[] = [];
  for (const url of extractUrlsFromText(content)) {
    if (!isInternalOrSkippedUrl(url)) {
      candidates.push(url);
      if (candidates.length >= MAX_PREVIEW_URLS) break;
    }
  }
  return candidates;
}

export function scheduleLinkPreviewUnfurl(params: {
  messageId: string;
  conversationId: string;
  content: string;
}): void {
  const candidateUrls = extractPreviewCandidateUrls(params.content);
  if (candidateUrls.length === 0) return;
  void (async () => {
    try {
      const previews = (await Promise.all(candidateUrls.map(fetchSingleLinkPreview))).filter(
        (i): i is LinkPreviewDTO => i !== null,
      );
      if (previews.length === 0) return;
      const [updated] = await db
        .update(messages)
        .set({ linkPreviews: previews })
        .where(
          and(
            eq(messages.id, params.messageId),
            eq(messages.conversationId, params.conversationId),
            isNull(messages.deletedAt),
            eq(messages.content, params.content),
          ),
        )
        .returning();
      if (!updated) return;
      const [dto] = await hydrateMessages([updated], null);
      if (dto)
        getSocketServer()?.to(`conversation:${params.conversationId}`).emit("message:updated", dto);
    } catch {
      /* best-effort */
    }
  })();
}
