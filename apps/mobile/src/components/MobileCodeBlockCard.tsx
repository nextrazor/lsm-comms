import Ionicons from "@expo/vector-icons/Ionicons";
import {
  extensionForCodeLang,
  type HighlightToken,
  renderMermaidToSvg,
  tokenizeCodeBlock,
} from "@lsm/shared/client";
import { File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import * as Sharing from "expo-sharing";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, Share, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import type { ThemePalette } from "../theme";
import { copyText } from "../ui";
import type { createMobileMarkdownStyles } from "./mobileMarkdownStyles";

function sanitizeCheckKey(key: string): string {
  return `lsm_chk_${key.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 48)}`;
}

const TOKEN_COLOR_DARK: Record<HighlightToken["kind"], string> = {
  plain: "#e2e8f0",
  keyword: "#c084fc",
  string: "#6ee7b7",
  comment: "#64748b",
  number: "#fcd34d",
  type: "#7dd3fc",
  fn: "#93c5fd",
};

const TOKEN_COLOR_LIGHT: Record<HighlightToken["kind"], string> = {
  plain: "#0f172a",
  keyword: "#7c3aed",
  string: "#047857",
  comment: "#64748b",
  number: "#b45309",
  type: "#0369a1",
  fn: "#4338ca",
};

const persistedChecks = new Map<string, boolean>();

function stripUnsafeMarkup(raw: string): string {
  return raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript\s*:/gi, "blocked:")
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, "")
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, "");
}

function buildVisualPreview(
  language: string | null,
  code: string,
  isDark: boolean,
  colors: ThemePalette,
): { title: string; html: string } | null {
  const norm = (language ?? "").trim().toLowerCase();
  const bg = colors.surface;
  const fg = colors.text;
  const csp =
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data: https:;\" />";
  const wrapHtml = (body: string, centered: boolean) =>
    `<!doctype html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=4"/>${csp}<style>html,body{margin:0;padding:8px;background:${bg};color:${fg};font-family:-apple-system,Roboto,sans-serif;font-size:13px;line-height:1.45;${centered ? "display:flex;align-items:center;justify-content:center;min-height:160px;" : ""}}svg{max-width:100%;height:auto;display:block;}</style></head><body>${body}</body></html>`;

  if (norm === "mermaid") {
    const svg = renderMermaidToSvg(code, isDark ? "dark" : "light");
    if (!svg) return null;
    return { title: "Схема Mermaid", html: wrapHtml(stripUnsafeMarkup(svg), true) };
  }
  if (norm === "svg" || (code.trim().startsWith("<svg") && code.includes("</svg>"))) {
    const match = /<svg[\s\S]*<\/svg>/i.exec(code);
    if (!match) return null;
    return { title: "SVG превью", html: wrapHtml(stripUnsafeMarkup(match[0]), true) };
  }
  if (norm === "html" || norm === "htm") {
    return { title: "HTML превью", html: wrapHtml(stripUnsafeMarkup(code), false) };
  }
  return null;
}

export function MobileCodeBlockCard({
  language,
  code,
  styles,
  colors,
  isDark,
}: {
  language: string | null;
  code: string;
  styles: ReturnType<typeof createMobileMarkdownStyles>;
  colors: ThemePalette;
  isDark: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [wrapped, setWrapped] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const visual = useMemo(
    () => buildVisualPreview(language, code, isDark, colors),
    [language, code, isDark, colors],
  );
  const [previewMode, setPreviewMode] = useState(() => Boolean(visual));
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const palette = isDark ? TOKEN_COLOR_DARK : TOKEN_COLOR_LIGHT;

  useEffect(() => {
    setPreviewMode(Boolean(visual));
  }, [visual]);

  const highlightedLines = useMemo(
    () =>
      tokenizeCodeBlock(code, language).map((rawTokens, i) => {
        const seen = new Map<string, number>();
        const tokens = rawTokens.map((tok) => {
          const sig = `${tok.kind}:${tok.text.slice(0, 12)}`;
          const count = (seen.get(sig) ?? 0) + 1;
          seen.set(sig, count);
          return { ...tok, id: `${i + 1}-${sig}-${count}` };
        });
        return { lineNo: i + 1, tokens };
      }),
    [code, language],
  );

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const handleCopy = () => {
    void copyText(code).then((ok) => {
      if (!ok) return;
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1800);
    });
  };

  const handleSaveOrShareFile = async () => {
    const ext = extensionForCodeLang(language);
    const filename = `snippet-${Date.now()}.${ext}`;
    let file: File | null = null;
    try {
      file = new File(Paths.cache, filename);
      file.create({ overwrite: true });
      file.write(code);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, {
          dialogTitle: `Сохранить ${filename}`,
          UTI: "public.plain-text",
        });
        return;
      }
    } catch {
      // Fallback below
    } finally {
      try {
        file?.delete();
      } catch {
        // Ignore cleanup failure
      }
    }
    await Share.share({ title: filename, message: code }).catch(() => {});
  };

  const body = (
    <View style={{ padding: 10, flex: wrapped ? 1 : undefined }}>
      {highlightedLines.map((row) => (
        <View key={`ln-${row.lineNo}`} style={{ flexDirection: "row", gap: 8 }}>
          <Text
            style={{
              width: 24,
              textAlign: "right",
              fontSize: 11,
              lineHeight: 18,
              color: colors.textDim,
            }}
          >
            {row.lineNo}
          </Text>
          <Text selectable style={[styles.codeBody, { padding: 0, flexShrink: wrapped ? 1 : 0 }]}>
            {row.tokens.length === 0
              ? " "
              : row.tokens.map((tok) => (
                  <Text
                    key={tok.id}
                    style={{
                      color: palette[tok.kind],
                      fontStyle: tok.kind === "comment" ? "italic" : "normal",
                      fontWeight: tok.kind === "keyword" ? "600" : "400",
                    }}
                  >
                    {tok.text}
                  </Text>
                ))}
          </Text>
        </View>
      ))}
    </View>
  );

  return (
    <View style={styles.codeBlock}>
      <View style={styles.codeHeader}>
        <Text style={styles.codeLang} numberOfLines={1}>
          {visual ? visual.title : language || "код"}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          {visual ? (
            <Pressable
              onPress={() => setPreviewMode((p) => !p)}
              style={({ pressed }) => [styles.copyBtn, pressed && { opacity: 0.7 }]}
              accessibilityLabel={previewMode ? "Показать код" : "Показать превью"}
            >
              <Ionicons
                name={previewMode ? "code-slash-outline" : "eye-outline"}
                size={13}
                color={colors.primary}
              />
              <Text style={[styles.copyText, { color: colors.primary }]}>
                {previewMode ? "Код" : "Превью"}
              </Text>
            </Pressable>
          ) : null}
          {visual && previewMode ? (
            <Pressable
              onPress={() => setFullscreen(true)}
              style={({ pressed }) => [styles.copyBtn, pressed && { opacity: 0.7 }]}
              accessibilityLabel="Открыть на весь экран"
            >
              <Ionicons name="expand-outline" size={13} color={colors.textMuted} />
            </Pressable>
          ) : (
            <Pressable
              onPress={() => setWrapped((w) => !w)}
              style={({ pressed }) => [styles.copyBtn, pressed && { opacity: 0.7 }]}
              accessibilityLabel={wrapped ? "Отключить перенос строк" : "Включить перенос строк"}
            >
              <Ionicons
                name="return-down-back-outline"
                size={13}
                color={wrapped ? colors.primary : colors.textMuted}
              />
            </Pressable>
          )}
          <Pressable
            onPress={() => {
              void handleSaveOrShareFile();
            }}
            style={({ pressed }) => [styles.copyBtn, pressed && { opacity: 0.7 }]}
            accessibilityLabel="Экспортировать код файлом"
          >
            <Ionicons name="download-outline" size={13} color={colors.textMuted} />
          </Pressable>
          <Pressable
            onPress={handleCopy}
            style={({ pressed }) => [styles.copyBtn, pressed && { opacity: 0.7 }]}
            accessibilityLabel="Копировать код"
          >
            <Ionicons
              name={copied ? "checkmark" : "copy-outline"}
              size={13}
              color={copied ? colors.success : colors.textMuted}
            />
            <Text style={[styles.copyText, copied && { color: colors.success }]}>
              {copied ? "Скопировано" : "Копировать"}
            </Text>
          </Pressable>
        </View>
      </View>

      {visual && previewMode ? (
        <View style={{ height: 220, backgroundColor: colors.surface }}>
          <WebView
            originWhitelist={["about:blank"]}
            javaScriptEnabled={false}
            domStorageEnabled={false}
            allowFileAccess={false}
            mixedContentMode="never"
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            source={{ html: visual.html }}
            style={{ flex: 1, backgroundColor: colors.surface }}
          />
        </View>
      ) : wrapped ? (
        body
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator>
          {body}
        </ScrollView>
      )}

      {visual ? (
        <Modal
          visible={fullscreen}
          animationType="slide"
          onRequestClose={() => setFullscreen(false)}
        >
          <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderBottomWidth: 1,
                borderBottomColor: colors.surfaceBorder,
                backgroundColor: colors.surface,
              }}
            >
              <Text style={{ color: colors.text, fontSize: 15, fontWeight: "700" }}>
                {visual.title}
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Pressable onPress={handleCopy} style={styles.copyBtn}>
                  <Ionicons
                    name={copied ? "checkmark" : "copy-outline"}
                    size={18}
                    color={copied ? colors.success : colors.text}
                  />
                </Pressable>
                <Pressable
                  onPress={() => {
                    void handleSaveOrShareFile();
                  }}
                  style={styles.copyBtn}
                >
                  <Ionicons name="share-outline" size={18} color={colors.text} />
                </Pressable>
                <Pressable
                  onPress={() => setFullscreen(false)}
                  style={{ paddingHorizontal: 8, paddingVertical: 4 }}
                >
                  <Ionicons name="close" size={22} color={colors.text} />
                </Pressable>
              </View>
            </View>
            <WebView
              originWhitelist={["about:blank"]}
              javaScriptEnabled={false}
              domStorageEnabled={false}
              allowFileAccess={false}
              mixedContentMode="never"
              scalesPageToFit
              source={{ html: visual.html }}
              style={{ flex: 1, backgroundColor: colors.surface }}
            />
          </SafeAreaView>
        </Modal>
      ) : null}
    </View>
  );
}

export function MobileCheckItem({
  initialChecked,
  persistKey,
  children,
  styles,
  colors,
}: {
  initialChecked: boolean;
  persistKey?: string;
  children: ReactNode;
  styles: ReturnType<typeof createMobileMarkdownStyles>;
  colors: ThemePalette;
}) {
  const [checked, setChecked] = useState(() =>
    persistKey && persistedChecks.has(persistKey)
      ? (persistedChecks.get(persistKey) ?? initialChecked)
      : initialChecked,
  );
  useEffect(() => {
    if (!persistKey || persistedChecks.has(persistKey)) return;
    let alive = true;
    void SecureStore.getItemAsync(sanitizeCheckKey(persistKey))
      .then((v) => {
        if (!alive || v === null) return;
        const val = v === "1";
        persistedChecks.set(persistKey, val);
        setChecked(val);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [persistKey]);
  return (
    <Pressable
      onPress={() =>
        setChecked((c) => {
          const next = !c;
          if (persistKey) {
            if (persistedChecks.size > 400) persistedChecks.clear();
            persistedChecks.set(persistKey, next);
            void SecureStore.setItemAsync(sanitizeCheckKey(persistKey), next ? "1" : "0").catch(
              () => {},
            );
          }
          return next;
        })
      }
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      style={styles.listRow}
    >
      <Ionicons
        name={checked ? "checkbox" : "square-outline"}
        size={16}
        color={checked ? colors.success : colors.textMuted}
        style={{ marginTop: 2, marginRight: 6 }}
      />
      <Text
        selectable
        style={[
          styles.listItemText,
          checked && { textDecorationLine: "line-through", opacity: 0.6 },
        ]}
      >
        {children}
      </Text>
    </Pressable>
  );
}
