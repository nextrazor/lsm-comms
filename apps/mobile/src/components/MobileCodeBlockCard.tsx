import Ionicons from "@expo/vector-icons/Ionicons";
import { type HighlightToken, tokenizeCodeBlock } from "@lsm/shared/client";
import * as SecureStore from "expo-secure-store";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Clipboard, Pressable, ScrollView, Share, Text, View } from "react-native";
import type { ThemePalette } from "../theme";
import type { createMobileMarkdownStyles } from "./mobileMarkdownStyles";

function parseDiagramPreview(
  language: string | null,
  code: string,
): {
  title: string;
  edges: Array<{ id: string; from: string; to: string; label?: string }>;
} | null {
  const norm = (language ?? "").trim().toLowerCase();
  if (norm === "mermaid") {
    const edges: Array<{ id: string; from: string; to: string; label?: string }> = [];
    const labels = new Map<string, string>();
    const cleanNode = (raw: string) => {
      const m = /^([A-Za-z0-9_-]+)(?:\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\})?/.exec(raw.trim());
      if (!m) return raw.trim().slice(0, 28);
      const id = m[1]!;
      const lbl = (m[2] ?? m[3] ?? m[4] ?? id).replace(/^["']|["']$/g, "").trim();
      if (!labels.has(id) || lbl !== id) labels.set(id, lbl);
      return labels.get(id) ?? id;
    };
    for (const rawLn of code.split(/\r?\n/)) {
      const ln = rawLn.trim();
      const fm = /^(.+?)\s*(?:--(?:>|[^>]*-->)|==>|-\.->)\s*(?:\|([^|]+)\|\s*)?(.+)$/.exec(ln);
      if (fm) {
        const from = cleanNode(fm[1]!);
        const to = cleanNode(fm[3]!);
        edges.push({ id: `e-${edges.length}-${from}-${to}`, from, to, label: fm[2]?.trim() });
        continue;
      }
      const sm = /^([^:\->]+?)\s*--?>?>?\s*([^:]+?)\s*:\s*(.+)$/.exec(ln);
      if (sm) {
        const from = sm[1]!.trim();
        const to = sm[2]!.trim();
        edges.push({ id: `s-${edges.length}-${from}-${to}`, from, to, label: sm[3]!.trim() });
      }
    }
    return edges.length > 0 ? { title: "Схема Mermaid", edges: edges.slice(0, 12) } : null;
  }
  if (norm === "svg" && code.includes("<svg")) {
    const texts = Array.from(code.matchAll(/<text[^>]*>([^<]+)<\/text>/gi))
      .map((m) => m[1]!.trim())
      .filter((t) => t.length > 2);
    return {
      title: texts[0] ? `Векторный визуал: ${texts[0]}` : "Векторный SVG-визуал",
      edges: texts
        .slice(1, 5)
        .map((t, i) => ({ id: `svg-${i}-${t.slice(0, 12)}`, from: `Слой ${i + 1}`, to: t })),
    };
  }
  return null;
}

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
  const [wrapped, setWrapped] = useState(false);
  const diagramPreview = useMemo(() => parseDiagramPreview(language, code), [language, code]);
  const [previewMode, setPreviewMode] = useState(() => Boolean(diagramPreview));
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const palette = isDark ? TOKEN_COLOR_DARK : TOKEN_COLOR_LIGHT;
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
    if (typeof Clipboard?.setString !== "function") return;
    Clipboard.setString(code);
    setCopied(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 1800);
  };
  const handleShare = () => {
    void Share.share({ title: language || "code", message: code }).catch(() => {});
  };

  const body = (
    <View style={{ padding: 10, flex: wrapped ? 1 : undefined }}>
      {highlightedLines.map((row) => (
        <View key={`ln-${row.lineNo}`} style={{ flexDirection: "row", gap: 8 }}>
          <Text
            style={{
              width: 22,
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
        <Text style={styles.codeLang}>
          {language || "code"} · {highlightedLines.length} стр.
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {diagramPreview ? (
            <Pressable hitSlop={8} onPress={() => setPreviewMode((p) => !p)} style={styles.copyBtn}>
              <Ionicons
                name={previewMode ? "code-slash-outline" : "eye-outline"}
                size={12}
                color={colors.primary}
              />
              <Text style={[styles.copyText, { color: colors.primary }]}>
                {previewMode ? "Код" : "Превью"}
              </Text>
            </Pressable>
          ) : null}
          {!previewMode ? (
            <Pressable hitSlop={8} onPress={() => setWrapped((w) => !w)}>
              <Ionicons
                name="return-down-back-outline"
                size={14}
                color={wrapped ? colors.primary : colors.textMuted}
              />
            </Pressable>
          ) : null}
          <Pressable hitSlop={8} onPress={handleShare}>
            <Ionicons name="share-outline" size={14} color={colors.textMuted} />
          </Pressable>
          <Pressable
            hitSlop={8}
            style={({ pressed }) => [styles.copyBtn, pressed && { opacity: 0.72 }]}
            onPress={handleCopy}
          >
            <Ionicons
              name={copied ? "checkmark" : "copy-outline"}
              size={12}
              color={copied ? colors.success : colors.textMuted}
            />
            <Text style={[styles.copyText, copied && { color: colors.success }]}>
              {copied ? "Скопировано" : "Копировать"}
            </Text>
          </Pressable>
        </View>
      </View>
      {previewMode && diagramPreview ? (
        <View style={{ padding: 12, gap: 8 }}>
          <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text }}>
            {diagramPreview.title}
          </Text>
          {diagramPreview.edges.map((ed) => (
            <View
              key={ed.id}
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                alignItems: "center",
                gap: 6,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.surfaceBorder,
                backgroundColor: colors.surface,
                paddingHorizontal: 10,
                paddingVertical: 7,
              }}
            >
              <Text style={{ fontSize: 11.5, fontWeight: "600", color: colors.primary }}>
                {ed.from}
              </Text>
              <Ionicons name="arrow-forward" size={12} color={colors.textMuted} />
              {ed.label ? (
                <Text style={{ fontSize: 10.5, color: colors.textMuted }}>({ed.label})</Text>
              ) : null}
              <Text style={{ fontSize: 11.5, fontWeight: "600", color: colors.text }}>{ed.to}</Text>
            </View>
          ))}
        </View>
      ) : wrapped ? (
        body
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator>
          {body}
        </ScrollView>
      )}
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
      ? persistedChecks.get(persistKey)!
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
