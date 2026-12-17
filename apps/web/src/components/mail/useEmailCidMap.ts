import {
  type ExchangeMailAttachmentDTO,
  getAttachmentCidLookupKeys,
  selectCidInlineAttachments,
} from "@lsm/shared/client";
import { useEffect, useMemo, useRef, useState } from "react";

const MAX_CID_DATA_CACHE = 160;
const cidDataUrlCache = new Map<string, string>();

function setCachedCidDataUrl(cacheKey: string, dataUrl: string): void {
  if (cidDataUrlCache.has(cacheKey)) cidDataUrlCache.delete(cacheKey);
  cidDataUrlCache.set(cacheKey, dataUrl);
  if (cidDataUrlCache.size > MAX_CID_DATA_CACHE) {
    const oldest = cidDataUrlCache.keys().next().value;
    if (oldest !== undefined) cidDataUrlCache.delete(oldest);
  }
}

async function resolveBlobUrlToDataUrl(blobUrl: string): Promise<string | null> {
  if (blobUrl.startsWith("data:")) return blobUrl;
  try {
    const resp = await fetch(blobUrl);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  } finally {
    if (blobUrl.startsWith("blob:")) URL.revokeObjectURL(blobUrl);
  }
}

function populateCidLookupMap(
  map: Record<string, string>,
  att: ExchangeMailAttachmentDTO,
  url: string,
): void {
  for (const key of getAttachmentCidLookupKeys(att)) {
    if (!map[key]) map[key] = url;
  }
}

/**
 * Fetches and caches inline CID images as stable data: URLs so parent re-renders
 * (e.g. markReadOnOpen or background Exchange sync) never revoke active image URLs.
 */
export function useEmailCidMap(opts: {
  messageId: string;
  bodyHtml: string | null;
  attachments: ExchangeMailAttachmentDTO[];
  onFetchAttachmentBlobUrl?: (
    messageId: string,
    att: ExchangeMailAttachmentDTO,
  ) => Promise<string | null>;
  getAttachmentUrl?: (messageId: string, attachmentId: string, download?: boolean) => string;
}): Record<string, string> | undefined {
  const { messageId, bodyHtml, attachments, onFetchAttachmentBlobUrl, getAttachmentUrl } = opts;
  const [cidDataMap, setCidDataMap] = useState<Record<string, string> | undefined>(undefined);

  const cidAtts = useMemo(
    () => selectCidInlineAttachments(attachments, bodyHtml),
    [attachments, bodyHtml],
  );
  const cidAttsKey = useMemo(
    () =>
      cidAtts
        .map((a) => `${a.attachmentId}|${a.contentId ?? ""}|${a.name}`)
        .sort()
        .join(";;"),
    [cidAtts],
  );
  const cidAttsRef = useRef(cidAtts);
  cidAttsRef.current = cidAtts;
  const fetchBlobRef = useRef(onFetchAttachmentBlobUrl);
  fetchBlobRef.current = onFetchAttachmentBlobUrl;
  const hasBlobFetcher = Boolean(onFetchAttachmentBlobUrl);

  useEffect(() => {
    const currentAtts = cidAttsRef.current;
    if (!cidAttsKey || currentAtts.length === 0 || !hasBlobFetcher) {
      setCidDataMap(undefined);
      return;
    }
    let active = true;
    const map: Record<string, string> = {};
    const missing: ExchangeMailAttachmentDTO[] = [];
    for (const a of currentAtts) {
      const cached = cidDataUrlCache.get(`${messageId}:${a.attachmentId}`);
      if (cached) populateCidLookupMap(map, a, cached);
      else missing.push(a);
    }
    if (Object.keys(map).length > 0) setCidDataMap({ ...map });
    if (missing.length === 0) return;

    const loadMissing = async (
      targets: ExchangeMailAttachmentDTO[],
    ): Promise<ExchangeMailAttachmentDTO[]> => {
      const failed: ExchangeMailAttachmentDTO[] = [];
      const fetcher = fetchBlobRef.current;
      if (!fetcher) return [];
      await Promise.all(
        targets.map(async (a) => {
          const blobUrl = await fetcher(messageId, a).catch(() => null);
          const dataUrl = blobUrl ? await resolveBlobUrlToDataUrl(blobUrl) : null;
          if (dataUrl) {
            setCachedCidDataUrl(`${messageId}:${a.attachmentId}`, dataUrl);
            populateCidLookupMap(map, a, dataUrl);
          } else {
            failed.push(a);
          }
        }),
      );
      return failed;
    };

    let retryTimer: number | undefined;
    void (async () => {
      const failed = await loadMissing(missing);
      if (!active) return;
      if (Object.keys(map).length > 0) setCidDataMap({ ...map });
      if (failed.length > 0) {
        retryTimer = window.setTimeout(() => {
          void loadMissing(failed).then(() => {
            if (active && Object.keys(map).length > 0) setCidDataMap({ ...map });
          });
        }, 600);
      }
    })();
    return () => {
      active = false;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
    };
  }, [messageId, cidAttsKey, hasBlobFetcher]);

  return useMemo(() => {
    if (cidDataMap) return cidDataMap;
    if (onFetchAttachmentBlobUrl || !getAttachmentUrl) return undefined;
    const map: Record<string, string> = {};
    for (const a of cidAtts) {
      populateCidLookupMap(map, a, getAttachmentUrl(messageId, a.attachmentId, false));
    }
    return Object.keys(map).length > 0 ? map : undefined;
  }, [cidDataMap, onFetchAttachmentBlobUrl, cidAtts, getAttachmentUrl, messageId]);
}
