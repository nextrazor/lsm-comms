import Ionicons from "@expo/vector-icons/Ionicons";
import {
  type ExchangeMailAttachmentDTO,
  getAttachmentCidLookupKeys,
  resolveCidFromMap,
  selectCidInlineAttachments,
  splitPlainTextQuote,
  toSafeAttachmentCacheKey,
} from "@lsm/shared/client";
import { File, Paths } from "expo-file-system";
import { useEffect, useMemo, useRef, useState } from "react";
import { Linking, Pressable, Text, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { buildExchangeMailAttachmentUrl } from "../../api";
import { routeInAppLink } from "../../lib/inAppLinks";
import { useAppTheme } from "../../theme";
import { Btn, createThemedStyles } from "../../ui";

export interface EmailHtmlWebViewProps {
  serverUrl: string;
  token: string;
  messageId: string;
  bodyHtml: string | null;
  bodyText: string | null;
  bodyPreview: string | null;
  attachments?: ExchangeMailAttachmentDTO[];
  fromEmail: string | null;
  autoLoadExternalImages: boolean;
  trustedImageSenders?: string[];
  readerTheme: "auto" | "light" | "dark";
  collapseQuotedText: boolean;
  onTrustSender?: (email: string) => void;
  onComposeToEmail?: (email: string) => void;
}

const MAX_MOBILE_CID_CACHE = 120;
const mobileCidDataCache = new Map<string, string>();

function setMobileCidCache(key: string, dataUrl: string): void {
  if (mobileCidDataCache.has(key)) mobileCidDataCache.delete(key);
  mobileCidDataCache.set(key, dataUrl);
  if (mobileCidDataCache.size > MAX_MOBILE_CID_CACHE) {
    const oldest = mobileCidDataCache.keys().next().value;
    if (oldest !== undefined) mobileCidDataCache.delete(oldest);
  }
}

function isTinyPixelAttrs(attrs: string): boolean {
  const attrRe = /\b(?:width|height)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s/>]+))/gi;
  for (const m of attrs.matchAll(attrRe)) {
    const raw = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    const numM = /^(\d+(?:\.\d+)?)\s*(?:px)?$/i.exec(raw);
    if (numM?.[1] && Number(numM[1]) <= 2) return true;
  }
  const styleM = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
  const style = (styleM?.[1] ?? styleM?.[2] ?? "").toLowerCase();
  if (!style) return false;
  if (/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/.test(style)) return true;
  const sw = /(?:^|;)\s*width\s*:\s*(\d+(?:\.\d+)?)px\b/.exec(style);
  const sh = /(?:^|;)\s*height\s*:\s*(\d+(?:\.\d+)?)px\b/.exec(style);
  return Boolean((sw?.[1] && Number(sw[1]) <= 2) || (sh?.[1] && Number(sh[1]) <= 2));
}

function sanitizeAndInspectHtml(
  raw: string,
  allowExternal: boolean,
  cidMap: Record<string, string>,
): { html: string; blockedCount: number } {
  let blockedCount = 0;
  let cleaned = raw
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      /<(script|iframe|object|embed|applet|form|noscript|svg|math|template|head|base|meta|link)\b[^>]*>[\s\S]*?<\/\1>/gi,
      "",
    )
    .replace(/<(base|meta|link|embed|input|button)\b[^>]*\/?>/gi, "")
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(
      /(href|src|action|formaction)\s*=\s*(["'])\s*(?:javascript|vbscript|data:text\/html)[^"']*\2/gi,
      '$1="#"',
    );

  // Strip 1x1 / hidden tracking pixels and resolve inline cid: images
  cleaned = cleaned.replace(/<img\b([^>]*)>/gi, (full, attrs: string) => {
    const srcMatch = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s/>]+))/i.exec(attrs);
    const srcVal = (srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? "").trim();

    if (/^cid:/i.test(srcVal)) {
      const resolved = resolveCidFromMap(srcVal, cidMap);
      if (resolved) {
        return `<img${attrs.replace(/\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s/>]+)/i, `src="${resolved}"`)}>`;
      }
      return "";
    }

    if (isTinyPixelAttrs(attrs)) return "";

    if (/^(?:https?:)?\/\//i.test(srcVal) && !allowExternal) {
      blockedCount += 1;
      return `<span class="lsm-blocked-img">Внешнее изображение скрыто</span>`;
    }
    return full;
  });

  if (Object.keys(cidMap).length > 0 && /url\(\s*['"]?cid:/i.test(cleaned)) {
    cleaned = cleaned.replace(/url\(\s*(['"]?)(cid:[^'")\s]+)\1\s*\)/gi, (m, _q, cid: string) => {
      const resolved = resolveCidFromMap(cid, cidMap);
      return resolved ? `url("${resolved}")` : m;
    });
  }

  if (!allowExternal) {
    cleaned = cleaned.replace(/url\((["']?)https?:\/\/[^)]+\1\)/gi, "none");
  }

  return { html: cleaned, blockedCount };
}

function wrapCollapsibleHtmlQuote(html: string): { html: string; hasQuote: boolean } {
  const markers = [
    /<div[^>]+id=["']divRplyFwdMsg["'][^>]*>/i,
    /<div[^>]+class=["'][^"']*gmail_quote[^"']*["'][^>]*>/i,
    /<blockquote[^>]+type=["']cite["'][^>]*>/i,
    /<div[^>]+class=["'][^"']*OutlookMessageHeader[^"']*["'][^>]*>/i,
  ];
  for (const re of markers) {
    const match = re.exec(html);
    if (match && match.index > 20) {
      const before = html.slice(0, match.index);
      const quote = html.slice(match.index);
      return {
        hasQuote: true,
        html: `${before}<details class="lsm-quote-details"><summary>Показать цитируемый текст</summary><div class="lsm-quote-inner">${quote}</div></details>`,
      };
    }
  }
  return { html, hasQuote: false };
}

function buildEmailDocument(bodyHtml: string, darkMode: boolean, allowExternal: boolean): string {
  const imgCsp = allowExternal ? "data: cid: https: http:" : "data: cid:";
  const bg = darkMode ? "#121722" : "#ffffff";
  const fg = darkMode ? "#e2e8f0" : "#0f172a";
  const linkColor = darkMode ? "#60a5fa" : "#2563eb";
  const borderColor = darkMode ? "#2a3346" : "#cbd5e1";
  const quoteFg = darkMode ? "#94a3b8" : "#475569";
  const darkOverrideCss = darkMode
    ? `
      body, table, td, th, div, p, span, font {
        background-color: transparent !important;
        color: ${fg} !important;
      }
      body { background-color: ${bg} !important; }
    `
    : "";

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=3.0" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${imgCsp}; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:;" />
<style>
  html, body {
    margin: 0;
    padding: 4px 2px 10px 2px;
    background-color: ${bg};
    color: ${fg};
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 14.5px;
    line-height: 1.5;
    word-wrap: break-word;
    overflow-wrap: anywhere;
  }
  ${darkOverrideCss}
  a { color: ${linkColor} !important; text-decoration: underline; }
  img { max-width: 100% !important; height: auto !important; }
  table { max-width: 100% !important; border-collapse: collapse; }
  pre, code { white-space: pre-wrap; word-break: break-word; font-size: 12.5px; }
  blockquote {
    margin: 8px 0;
    padding: 4px 10px;
    border-left: 3px solid ${borderColor};
    color: ${quoteFg} !important;
  }
  .lsm-blocked-img {
    display: inline-block;
    padding: 4px 8px;
    margin: 2px 0;
    border-radius: 6px;
    border: 1px dashed ${borderColor};
    font-size: 11.5px;
    color: ${quoteFg} !important;
  }
  .lsm-quote-details summary {
    display: inline-block;
    margin: 8px 0;
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid ${borderColor};
    font-size: 12px;
    font-weight: 600;
    color: ${linkColor};
    cursor: pointer;
    list-style: none;
  }
  .lsm-quote-inner { margin-top: 6px; }
</style>
</head>
<body>
  <div id="lsm-mail-root">${bodyHtml}</div>
  <script>
    (function() {
      var last = 0;
      function post() {
        var root = document.getElementById('lsm-mail-root');
        var h = Math.max(48, (root ? root.scrollHeight : document.body.scrollHeight) + 16);
        if (Math.abs(h - last) > 2) {
          last = h;
          window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'height', height: h }));
        }
      }
      if (typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(post).observe(document.body);
      }
      window.addEventListener('load', post);
      document.addEventListener('toggle', function() { setTimeout(post, 40); }, true);
      setTimeout(post, 60);
      setTimeout(post, 300);
    })();
  </script>
</body>
</html>`;
}

function LinkifiedPlainText({
  text,
  onComposeToEmail,
}: {
  text: string;
  onComposeToEmail?: (email: string) => void;
}) {
  const s = useStyles();
  const segments = useMemo(() => {
    const rawParts = text.split(
      /(https?:\/\/[^\s<>]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g,
    );
    let offset = 0;
    return rawParts.map((part) => {
      const key = `${offset}:${part.slice(0, 12)}`;
      offset += part.length;
      return { key, part };
    });
  }, [text]);

  return (
    <Text style={s.plainText} selectable>
      {segments.map(({ key, part }) => {
        if (/^https?:\/\//i.test(part)) {
          return (
            <Text
              key={`u-${key}`}
              style={s.plainLink}
              onPress={() => {
                if (routeInAppLink(part)) return;
                void Linking.openURL(part).catch(() => {});
              }}
            >
              {part}
            </Text>
          );
        }
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(part)) {
          return (
            <Text key={`e-${key}`} style={s.plainLink} onPress={() => onComposeToEmail?.(part)}>
              {part}
            </Text>
          );
        }
        return part;
      })}
    </Text>
  );
}

export function EmailHtmlWebView({
  serverUrl,
  token,
  messageId,
  bodyHtml,
  bodyText,
  bodyPreview,
  attachments = [],
  fromEmail,
  autoLoadExternalImages,
  trustedImageSenders = [],
  readerTheme,
  collapseQuotedText,
  onTrustSender,
  onComposeToEmail,
}: EmailHtmlWebViewProps) {
  const { colors, isDark } = useAppTheme();
  const s = useStyles();

  const senderTrusted = useMemo(() => {
    if (!fromEmail) return false;
    const norm = fromEmail.trim().toLowerCase();
    return trustedImageSenders.some((addr) => addr.trim().toLowerCase() === norm);
  }, [fromEmail, trustedImageSenders]);

  const [allowOnce, setAllowOnce] = useState(false);
  const [plainQuoteOpen, setPlainQuoteOpen] = useState(false);
  const [overrideDark, setOverrideDark] = useState<boolean | null>(null);
  const [webHeight, setWebHeight] = useState(140);
  const [cidMap, setCidMap] = useState<Record<string, string>>({});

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

  const lastMessageIdRef = useRef(messageId);
  useEffect(() => {
    if (lastMessageIdRef.current !== messageId) {
      lastMessageIdRef.current = messageId;
      setAllowOnce(false);
      setPlainQuoteOpen(false);
      setOverrideDark(null);
      setWebHeight(140);
    }
  }, [messageId]);

  useEffect(() => {
    const inline = cidAttsRef.current;
    if (!bodyHtml || !cidAttsKey || inline.length === 0 || !token) {
      setCidMap({});
      return;
    }
    let active = true;
    const map: Record<string, string> = {};
    const missing: ExchangeMailAttachmentDTO[] = [];
    const assignKeys = (att: ExchangeMailAttachmentDTO, dataUrl: string) => {
      for (const k of getAttachmentCidLookupKeys(att)) {
        if (!map[k]) map[k] = dataUrl;
      }
    };
    for (const att of inline) {
      const cached = mobileCidDataCache.get(`${messageId}:${att.attachmentId}`);
      if (cached) assignKeys(att, cached);
      else missing.push(att);
    }
    if (Object.keys(map).length > 0) setCidMap({ ...map });
    if (missing.length === 0) return;

    void Promise.all(
      missing.map(async (att) => {
        try {
          const url = buildExchangeMailAttachmentUrl(
            serverUrl,
            messageId,
            att.attachmentId,
            token,
            false,
          );
          const safeFile = `viewcid-${messageId.slice(-6)}-${toSafeAttachmentCacheKey(att.attachmentId)}`;
          const target = new File(Paths.cache, safeFile);
          const dl = await File.downloadFileAsync(url, target, {
            idempotent: true,
            headers: { Authorization: `Bearer ${token}` },
          });
          const b64 = await dl.base64();
          const ct = att.contentType?.toLowerCase().startsWith("image/")
            ? att.contentType
            : "image/png";
          const dataUrl = `data:${ct};base64,${b64}`;
          setMobileCidCache(`${messageId}:${att.attachmentId}`, dataUrl);
          assignKeys(att, dataUrl);
        } catch {
          // Skip unavailable inline image
        }
      }),
    ).then(() => {
      if (active) setCidMap({ ...map });
    });
    return () => {
      active = false;
    };
  }, [bodyHtml, cidAttsKey, messageId, serverUrl, token]);

  const effectiveExternal = autoLoadExternalImages || senderTrusted || allowOnce;
  const effectiveDark =
    overrideDark ?? (readerTheme === "dark" ? true : readerTheme === "light" ? false : isDark);

  const sanitized = useMemo(() => {
    if (!bodyHtml?.trim()) return null;
    const inspected = sanitizeAndInspectHtml(bodyHtml, effectiveExternal, cidMap);
    const wrapped = collapseQuotedText
      ? wrapCollapsibleHtmlQuote(inspected.html)
      : { html: inspected.html, hasQuote: false };
    return {
      doc: buildEmailDocument(wrapped.html, effectiveDark, effectiveExternal),
      blockedCount: inspected.blockedCount,
    };
  }, [bodyHtml, cidMap, collapseQuotedText, effectiveDark, effectiveExternal]);

  const handleWebMessage = (event: WebViewMessageEvent) => {
    try {
      const data = JSON.parse(event.nativeEvent.data) as { type?: string; height?: number };
      if (
        data.type === "height" &&
        typeof data.height === "number" &&
        Number.isFinite(data.height)
      ) {
        setWebHeight(Math.max(60, Math.min(8000, Math.ceil(data.height))));
      }
    } catch {
      // Ignore malformed messages
    }
  };

  if (!sanitized) {
    const rawText = bodyText || bodyPreview || "";
    const split = collapseQuotedText
      ? splitPlainTextQuote(rawText)
      : { main: rawText, quoted: null };
    return (
      <View style={s.plainWrap}>
        <LinkifiedPlainText text={split.main} onComposeToEmail={onComposeToEmail} />
        {split.quoted ? (
          <View style={s.quoteToggleWrap}>
            <Btn
              label={plainQuoteOpen ? "Скрыть цитату" : "Показать цитату"}
              variant="outline"
              size="xs"
              onPress={() => setPlainQuoteOpen((v) => !v)}
            />
            {plainQuoteOpen ? (
              <View style={s.plainQuoteBox}>
                <LinkifiedPlainText text={split.quoted} onComposeToEmail={onComposeToEmail} />
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View style={s.root}>
      {sanitized.blockedCount > 0 ? (
        <View style={s.blockedBanner}>
          <Ionicons name="shield-checkmark-outline" size={15} color={colors.warningText} />
          <Text style={[s.blockedText, s.flex1]}>Скрыто изображений: {sanitized.blockedCount}</Text>
          <Btn label="Показать" size="xs" variant="outline" onPress={() => setAllowOnce(true)} />
          {fromEmail && onTrustSender ? (
            <Btn
              label="Всегда"
              size="xs"
              variant="secondary"
              onPress={() => onTrustSender(fromEmail)}
            />
          ) : null}
        </View>
      ) : null}

      <View style={s.themeToggleRow}>
        <Pressable
          onPress={() => setOverrideDark((cur) => !(cur ?? effectiveDark))}
          style={s.themeBtn}
        >
          <Ionicons
            name={effectiveDark ? "sunny-outline" : "moon-outline"}
            size={13}
            color={colors.textMuted}
          />
          <Text style={s.themeBtnText}>
            {effectiveDark ? "Светлый фон письма" : "Тёмный фон письма"}
          </Text>
        </Pressable>
      </View>

      <View
        style={[
          s.webBox,
          { height: webHeight, backgroundColor: effectiveDark ? "#121722" : "#ffffff" },
        ]}
      >
        <WebView
          originWhitelist={["about:blank", "data:"]}
          source={{ html: sanitized.doc }}
          style={{ height: webHeight, backgroundColor: "transparent" }}
          javaScriptEnabled
          scrollEnabled={false}
          showsVerticalScrollIndicator={false}
          setSupportMultipleWindows={false}
          onMessage={handleWebMessage}
          onShouldStartLoadWithRequest={(req) => {
            const url = req.url || "";
            if (url === "about:blank" || url.startsWith("data:")) return true;
            if (/^mailto:/i.test(url)) {
              const email = decodeURIComponent(url.replace(/^mailto:/i, "").split("?")[0] ?? "");
              if (email) onComposeToEmail?.(email);
              return false;
            }
            if (/^https?:\/\/|^lsmcomms:\/\/|^tel:/i.test(url)) {
              if (routeInAppLink(url)) return false;
              void Linking.openURL(url).catch(() => {});
              return false;
            }
            return false;
          }}
        />
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 8 },
  flex1: { flex: 1 },
  blockedBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    backgroundColor: colors.warningSurface,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  blockedText: { color: colors.warningText, fontSize: 12, fontWeight: "600" },
  themeToggleRow: { flexDirection: "row", justifyContent: "flex-end" },
  themeBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  themeBtnText: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
  webBox: { borderRadius: 10, overflow: "hidden" },
  plainWrap: { gap: 8 },
  plainText: { color: colors.text, fontSize: 14, lineHeight: 21 },
  plainLink: { color: colors.accent, textDecorationLine: "underline" },
  quoteToggleWrap: { gap: 8 },
  plainQuoteBox: {
    borderLeftWidth: 3,
    borderLeftColor: colors.borderStrong,
    paddingLeft: 10,
  },
}));
