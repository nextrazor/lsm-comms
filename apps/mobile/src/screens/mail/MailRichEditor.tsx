import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { useAppTheme } from "../../theme";
import { Btn, createThemedStyles } from "../../ui";

export interface MailRichEditorProps {
  editorKey: string;
  revision?: number;
  format: "html" | "text";
  htmlValue: string;
  plainValue: string;
  onChangeFormat: (next: "html" | "text") => void;
  onChangeHtml: (html: string, plainText: string) => void;
  onChangePlain: (text: string) => void;
  onPickInlineImages: () => Promise<string[]>;
  pickerBusy?: boolean;
}

function buildEditorDoc(initialHtml: string, isDark: boolean): string {
  const bg = isDark ? "#131926" : "#ffffff";
  const fg = isDark ? "#e2e8f0" : "#0f172a";
  const link = isDark ? "#60a5fa" : "#2563eb";
  const quoteBorder = isDark ? "#334155" : "#cbd5e1";

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline'; script-src 'unsafe-inline';" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    background: ${bg};
    color: ${fg};
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 14.5px;
    line-height: 1.5;
  }
  #editor {
    min-height: 170px;
    padding: 10px;
    outline: none;
    word-wrap: break-word;
    overflow-wrap: anywhere;
  }
  #editor:empty:before {
    content: "Текст письма...";
    color: #64748b;
  }
  a { color: ${link}; }
  img { max-width: 100%; height: auto; border-radius: 6px; }
  blockquote {
    margin: 6px 0;
    padding: 4px 10px;
    border-left: 3px solid ${quoteBorder};
    opacity: 0.85;
  }
</style>
</head>
<body>
  <div id="editor" contenteditable="true">${initialHtml}</div>
  <script>
    (function() {
      var ed = document.getElementById('editor');
      function emit() {
        var h = Math.max(185, ed.scrollHeight + 18);
        window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'change',
          html: ed.innerHTML,
          text: ed.innerText || '',
          height: h
        }));
      }
      ed.addEventListener('input', emit);
      ed.addEventListener('blur', emit);
      window.__lsmExec = function(cmd, arg) {
        ed.focus();
        document.execCommand(cmd, false, arg || null);
        emit();
      };
      window.__lsmInsertImg = function(urls) {
        ed.focus();
        for (var i = 0; i < urls.length; i++) {
          document.execCommand('insertImage', false, urls[i]);
        }
        emit();
      };
      window.__lsmSetHtml = function(nextHtml) {
        ed.innerHTML = nextHtml || '';
        emit();
      };
      setTimeout(emit, 80);
    })();
  </script>
</body>
</html>`;
}

export function MailRichEditor({
  editorKey,
  revision = 0,
  format,
  htmlValue,
  plainValue,
  onChangeFormat,
  onChangeHtml,
  onChangePlain,
  onPickInlineImages,
  pickerBusy,
}: MailRichEditorProps) {
  const { colors, isDark } = useAppTheme();
  const s = useStyles();
  const webRef = useRef<WebView | null>(null);
  const lastSeedKeyRef = useRef("");
  const lastRevisionRef = useRef(revision);
  const [editorHeight, setEditorHeight] = useState(200);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [seedHtml, setSeedHtml] = useState(htmlValue);

  useEffect(() => {
    const k = `${editorKey}:${format}`;
    if (lastSeedKeyRef.current !== k) {
      lastSeedKeyRef.current = k;
      lastRevisionRef.current = revision;
      setSeedHtml(htmlValue);
    } else if (lastRevisionRef.current !== revision) {
      lastRevisionRef.current = revision;
      if (format === "html") {
        webRef.current?.injectJavaScript(
          `window.__lsmSetHtml && window.__lsmSetHtml(${JSON.stringify(htmlValue)}); true;`,
        );
      }
    }
  }, [editorKey, format, htmlValue, revision]);

  const docHtml = useMemo(() => buildEditorDoc(seedHtml, isDark), [isDark, seedHtml]);

  const exec = (cmd: string, arg?: string) => {
    const js = `window.__lsmExec && window.__lsmExec(${JSON.stringify(cmd)}, ${JSON.stringify(arg ?? null)}); true;`;
    webRef.current?.injectJavaScript(js);
  };

  const handleMessage = (e: WebViewMessageEvent) => {
    try {
      const data = JSON.parse(e.nativeEvent.data) as {
        type?: string;
        html?: string;
        text?: string;
        height?: number;
      };
      if (data.type === "change") {
        if (typeof data.html === "string") {
          onChangeHtml(data.html, typeof data.text === "string" ? data.text : "");
        }
        if (typeof data.height === "number" && Number.isFinite(data.height)) {
          setEditorHeight(Math.max(185, Math.min(900, Math.ceil(data.height))));
        }
      }
    } catch {
      // Ignore invalid payload
    }
  };

  const tools: ReadonlyArray<{ label: string; onPress: () => void }> = [
    { label: "↺", onPress: () => exec("undo") },
    { label: "↻", onPress: () => exec("redo") },
    { label: "B", onPress: () => exec("bold") },
    { label: "I", onPress: () => exec("italic") },
    { label: "U", onPress: () => exec("underline") },
    { label: "S", onPress: () => exec("strikeThrough") },
    { label: "H2", onPress: () => exec("formatBlock", "H2") },
    { label: "• Список", onPress: () => exec("insertUnorderedList") },
    { label: "1. Список", onPress: () => exec("insertOrderedList") },
    { label: "Цитата", onPress: () => exec("formatBlock", "BLOCKQUOTE") },
    { label: "Синий", onPress: () => exec("foreColor", "#3b82f6") },
    { label: "Красный", onPress: () => exec("foreColor", "#ef4444") },
    { label: "Очист.", onPress: () => exec("removeFormat") },
  ];

  return (
    <View style={s.root}>
      <View style={s.modeRow}>
        <Text style={s.label}>Текст письма</Text>
        <Pressable
          onPress={() => onChangeFormat(format === "html" ? "text" : "html")}
          style={s.modeBtn}
        >
          <Ionicons name="code-outline" size={14} color={colors.accent} />
          <Text style={s.modeText}>
            {format === "html" ? "HTML (Перекл. в текст)" : "Простой текст"}
          </Text>
        </Pressable>
      </View>

      {format === "html" ? (
        <View style={s.editorCard}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.toolbar}
          >
            {tools.map((t) => (
              <Pressable key={t.label} onPress={t.onPress} style={s.toolBtn}>
                <Text style={s.toolText}>{t.label}</Text>
              </Pressable>
            ))}
            <Pressable onPress={() => setLinkOpen((v) => !v)} style={s.toolBtn}>
              <Ionicons name="link-outline" size={14} color={colors.text} />
            </Pressable>
            <Pressable
              disabled={pickerBusy}
              onPress={() => {
                void onPickInlineImages().then((urls) => {
                  if (urls.length > 0) {
                    webRef.current?.injectJavaScript(
                      `window.__lsmInsertImg && window.__lsmInsertImg(${JSON.stringify(urls)}); true;`,
                    );
                  }
                });
              }}
              style={s.toolBtn}
            >
              <Ionicons name="image-outline" size={14} color={colors.text} />
            </Pressable>
          </ScrollView>

          {linkOpen ? (
            <View style={s.linkBar}>
              <TextInput
                value={linkUrl}
                onChangeText={setLinkUrl}
                placeholder="https://example.com"
                placeholderTextColor={colors.textDim}
                autoCapitalize="none"
                keyboardType="url"
                style={s.linkInput}
              />
              <Btn
                label="Вставить"
                size="xs"
                disabled={!linkUrl.trim()}
                onPress={() => {
                  const raw = linkUrl.trim();
                  const href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
                  exec("createLink", href);
                  setLinkUrl("");
                  setLinkOpen(false);
                }}
              />
            </View>
          ) : null}

          <View style={{ height: editorHeight }}>
            <WebView
              ref={webRef}
              originWhitelist={["about:blank", "data:"]}
              source={{ html: docHtml }}
              style={{ height: editorHeight, backgroundColor: "transparent" }}
              javaScriptEnabled
              scrollEnabled={false}
              setSupportMultipleWindows={false}
              onMessage={handleMessage}
            />
          </View>
        </View>
      ) : (
        <TextInput
          value={plainValue}
          onChangeText={onChangePlain}
          placeholder="Текст письма..."
          placeholderTextColor={colors.textDim}
          multiline
          textAlignVertical="top"
          style={s.plainInput}
        />
      )}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  root: { gap: 6 },
  modeRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  label: { color: colors.textDim, fontSize: 12, fontWeight: "700" },
  modeBtn: { flexDirection: "row", alignItems: "center", gap: 4 },
  modeText: { color: colors.accent, fontSize: 12, fontWeight: "700" },
  editorCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
    overflow: "hidden",
  },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surfaceElevated,
  },
  toolBtn: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  toolText: { color: colors.text, fontSize: 12, fontWeight: "700" },
  linkBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    padding: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  linkInput: {
    flex: 1,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
    color: colors.text,
    paddingHorizontal: 9,
    paddingVertical: 5,
    fontSize: 13,
  },
  plainInput: {
    minHeight: 190,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surfaceSubtle,
    color: colors.text,
    padding: 12,
    fontSize: 14.5,
    lineHeight: 21,
  },
}));
