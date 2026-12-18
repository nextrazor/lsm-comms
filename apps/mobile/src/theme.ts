import { CHAT_THEME_TOKENS } from "@lsm/shared/client";
import * as SecureStore from "expo-secure-store";
import {
  createContext,
  createElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { TextStyle, ViewStyle } from "react-native";

export type ResolvedThemeMode = "dark" | "light";
export type ThemeMode = ResolvedThemeMode | "system";

const THEME_STORAGE_KEY = "lsm_theme";

export const SPACING = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const RADII = {
  xs: 6,
  sm: 8,
  md: 10,
  lg: 12,
  xl: 16,
  xxl: 20,
  pill: 9999,
  full: 9999,
} as const;
export const TYPOGRAPHY = {
  xs: { fontSize: 11, lineHeight: 15 },
  sm: { fontSize: 12, lineHeight: 16 },
  base: { fontSize: 14, lineHeight: 20 },
  md: { fontSize: 15, lineHeight: 21 },
  lg: { fontSize: 16, lineHeight: 22 },
  xl: { fontSize: 18, lineHeight: 24 },
  title: { fontSize: 20, lineHeight: 26 },
} as const;

export const TABULAR_NUMS: Pick<TextStyle, "fontVariant"> = { fontVariant: ["tabular-nums"] };

export function cardShadow(isDark: boolean): ViewStyle {
  return {
    shadowColor: isDark ? "#000000" : "#0f172a",
    shadowOpacity: isDark ? 0.28 : 0.06,
    shadowRadius: isDark ? 10 : 8,
    shadowOffset: { width: 0, height: isDark ? 4 : 2 },
    elevation: isDark ? 4 : 2,
  };
}

const CHAT_DARK = CHAT_THEME_TOKENS.dark;
const CHAT_LIGHT = CHAT_THEME_TOKENS.light;

const DARK_COLORS = {
  bg: "#0b0d11",
  rail: "#090b0f",
  chatBg: CHAT_DARK.chatBg,
  surface: "#11141a",
  surfaceSubtle: "#14171f",
  surfaceElevated: "#171b23",
  surfaceHover: "#1e232e",
  border: "rgba(255, 255, 255, 0.08)",
  borderStrong: "rgba(255, 255, 255, 0.14)",
  tint: "rgba(255, 255, 255, 0.04)",
  tintStrong: "rgba(255, 255, 255, 0.08)",
  scrim: "rgba(0, 0, 0, 0.72)",
  text: "#f3f6fb",
  textSecondary: "#d5dceb",
  textMuted: "#b8c3d6",
  textDim: "#94a3b8",
  accent: "#3b82f6",
  accentHover: "#2563eb",
  accentSoft: "rgba(59, 130, 246, 0.14)",
  selectionBg: "#1c2433",
  selectionText: "#f1f5f9",
  outgoingBubble: CHAT_DARK.bubbleOut,
  outgoingBubbleBorder: CHAT_DARK.bubbleOutBorder,
  outgoingText: CHAT_DARK.bubbleOutText,
  outgoingTextMuted: CHAT_DARK.bubbleOutMeta,
  incomingBubble: CHAT_DARK.bubbleIn,
  incomingBubbleBorder: CHAT_DARK.bubbleInBorder,
  aiBubble: "#1b1f2b",
  glass: "rgba(17, 20, 26, 0.9)",
  violet: "#a78bfa",
  violetText: "#ddd6fe",
  violetSurface: "rgba(139, 92, 246, 0.14)",
  violetBorder: "rgba(139, 92, 246, 0.3)",
  emerald: "#10b981",
  success: "#10b981",
  successText: "#6ee7b7",
  successSurface: "rgba(16, 185, 129, 0.15)",
  successBorder: "rgba(16, 185, 129, 0.35)",
  amber: "#f59e0b",
  warning: "#f59e0b",
  warningText: "#fcd34d",
  warningSurface: "rgba(245, 158, 11, 0.15)",
  warningBorder: "rgba(245, 158, 11, 0.35)",
  warningBannerBg: "#78350f",
  warningBannerText: "#fef3c7",
  rose: "#e11d48",
  danger: CHAT_DARK.danger,
  dangerText: "#fda4af",
  dangerSurface: "rgba(225, 29, 72, 0.14)",
  dangerBorder: "rgba(225, 29, 72, 0.35)",
  cyan: "#22d3ee",
  cyanFill: "#0e7490",
  cyanSurface: "rgba(6, 182, 212, 0.15)",
  cyanBorder: "rgba(6, 182, 212, 0.35)",
  cyanText: "#a5f3fc",
  info: "#3b82f6",
  infoText: "#93c5fd",
  infoSurface: "rgba(59, 130, 246, 0.14)",
  infoBorder: "rgba(59, 130, 246, 0.35)",
  primary: "#3b82f6",
  primaryDark: "#2563eb",
  primarySurface: "rgba(59, 130, 246, 0.14)",
  primaryText: "#93c5fd",
  surfaceBorder: "rgba(255, 255, 255, 0.08)",
  surfaceBorderStrong: "rgba(255, 255, 255, 0.14)",
  surfaceAlt: "#1e232e",
  backdrop: "rgba(0, 0, 0, 0.72)",
  overlay: "rgba(0, 0, 0, 0.72)",
  warn: "#f59e0b",
  warnSurface: "rgba(245, 158, 11, 0.15)",
  warnText: "#fcd34d",
  rowSeparator: "rgba(255, 255, 255, 0.06)",
  systemPill: "rgba(255, 255, 255, 0.07)",
  chipBg: "rgba(255, 255, 255, 0.06)",
  skeleton: "rgba(148, 163, 184, 0.1)",
  skeletonHighlight: "rgba(226, 232, 240, 0.18)",
  codeBg: "#090b0f",
  codeText: "#e2e8f0",
  codeHeaderBg: "rgba(255, 255, 255, 0.04)",
  cinemaBg: "#0e1015",
  cinemaSurface: "#12151c",
  cinemaBorder: "rgba(255, 255, 255, 0.08)",
  inputBg: "#14171f",
  botBadgeBg: CHAT_DARK.botBadgeBg,
  botBadgeText: CHAT_DARK.botBadgeText,
  liveGreen: "#22c55e",
  tickRead: "#7cc0ff",
  aiBubbleBorder: "rgba(129, 140, 248, 0.2)",
  reactionActiveOutBg: "rgba(255, 255, 255, 0.22)",
  reactionActiveOutBorder: "rgba(255, 255, 255, 0.42)",
  reactionActiveOutFg: "#ffffff",
  /** AA-contrast fills behind white text (FABs, unread badges, live/join/danger buttons). */
  accentFill: CHAT_DARK.accentFill,
  liveFill: CHAT_DARK.liveFill,
  dangerFill: "#dc2626",
} as const;

export type ThemePalette = {
  [K in keyof typeof DARK_COLORS]: string;
};

const LIGHT_COLORS: ThemePalette = {
  bg: "#f5f6f8",
  rail: "#eff1f5",
  chatBg: CHAT_LIGHT.chatBg,
  surface: "#ffffff",
  surfaceSubtle: "#f8f9fb",
  surfaceElevated: "#f3f5f8",
  surfaceHover: "#eaedf2",
  border: "rgba(15, 23, 42, 0.085)",
  borderStrong: "rgba(15, 23, 42, 0.15)",
  tint: "rgba(15, 23, 42, 0.035)",
  tintStrong: "rgba(15, 23, 42, 0.065)",
  scrim: "rgba(15, 23, 42, 0.42)",
  text: "#0f172a",
  textSecondary: "#334155",
  textMuted: "#475569",
  textDim: "#64748b",
  accent: "#2563eb",
  accentHover: "#1d4ed8",
  accentSoft: "rgba(37, 99, 235, 0.1)",
  selectionBg: "#ebf2fe",
  selectionText: "#0f172a",
  outgoingBubble: CHAT_LIGHT.bubbleOut,
  outgoingBubbleBorder: CHAT_LIGHT.bubbleOutBorder,
  outgoingText: CHAT_LIGHT.bubbleOutText,
  outgoingTextMuted: CHAT_LIGHT.bubbleOutMeta,
  incomingBubble: CHAT_LIGHT.bubbleIn,
  incomingBubbleBorder: CHAT_LIGHT.bubbleInBorder,
  aiBubble: "#ffffff",
  glass: "rgba(255, 255, 255, 0.92)",
  violet: "#4338ca",
  violetText: "#4338ca",
  violetSurface: "rgba(139, 92, 246, 0.14)",
  violetBorder: "rgba(139, 92, 246, 0.3)",
  emerald: "#059669",
  success: "#059669",
  successText: "#047857",
  successSurface: "rgba(5, 150, 105, 0.1)",
  successBorder: "rgba(5, 150, 105, 0.3)",
  amber: "#d97706",
  warning: "#d97706",
  warningText: "#92400e",
  warningSurface: "rgba(217, 119, 6, 0.12)",
  warningBorder: "rgba(217, 119, 6, 0.3)",
  warningBannerBg: "#fef3c7",
  warningBannerText: "#92400e",
  rose: "#e11d48",
  danger: CHAT_LIGHT.danger,
  dangerText: "#be123c",
  dangerSurface: "rgba(225, 29, 72, 0.09)",
  dangerBorder: "rgba(225, 29, 72, 0.25)",
  cyan: "#0f766e",
  cyanFill: "#0f766e",
  cyanSurface: "rgba(6, 182, 212, 0.12)",
  cyanBorder: "rgba(15, 118, 110, 0.28)",
  cyanText: "#0f766e",
  info: "#2563eb",
  infoText: "#1d4ed8",
  infoSurface: "rgba(37, 99, 235, 0.1)",
  infoBorder: "rgba(37, 99, 235, 0.28)",
  primary: "#2563eb",
  primaryDark: "#1d4ed8",
  primarySurface: "rgba(37, 99, 235, 0.1)",
  primaryText: "#1d4ed8",
  surfaceBorder: "rgba(15, 23, 42, 0.085)",
  surfaceBorderStrong: "rgba(15, 23, 42, 0.15)",
  surfaceAlt: "#eaedf2",
  backdrop: "rgba(15, 23, 42, 0.42)",
  overlay: "rgba(15, 23, 42, 0.42)",
  warn: "#d97706",
  warnSurface: "rgba(217, 119, 6, 0.12)",
  warnText: "#92400e",
  rowSeparator: "rgba(15, 23, 42, 0.07)",
  systemPill: "rgba(15, 23, 42, 0.06)",
  chipBg: "rgba(15, 23, 42, 0.05)",
  skeleton: "rgba(15, 23, 42, 0.06)",
  skeletonHighlight: "rgba(15, 23, 42, 0.12)",
  codeBg: "#f3f5f8",
  codeText: "#0f172a",
  codeHeaderBg: "rgba(15, 23, 42, 0.04)",
  cinemaBg: "#0e1015",
  cinemaSurface: "#12151c",
  cinemaBorder: "rgba(255, 255, 255, 0.08)",
  inputBg: "#f8f9fb",
  botBadgeBg: CHAT_LIGHT.botBadgeBg,
  botBadgeText: CHAT_LIGHT.botBadgeText,
  liveGreen: "#16a34a",
  tickRead: "#1d6ff2",
  aiBubbleBorder: "rgba(99, 102, 241, 0.16)",
  reactionActiveOutBg: "rgba(37, 99, 235, 0.16)",
  reactionActiveOutBorder: "rgba(37, 99, 235, 0.45)",
  reactionActiveOutFg: "#1d4ed8",
  accentFill: CHAT_LIGHT.accentFill,
  liveFill: CHAT_LIGHT.liveFill,
  dangerFill: "#dc2626",
};

export function getThemePalette(mode: ResolvedThemeMode): ThemePalette {
  return mode === "light" ? LIGHT_COLORS : DARK_COLORS;
}

export interface ThemeContextValue {
  mode: ThemeMode;
  resolvedMode: ResolvedThemeMode;
  colors: ThemePalette;
  isDark: boolean;
  setMode: (next: ThemeMode) => void;
  toggleTheme: () => void;
}

const memoryThemeFallback: { mode: ThemeMode } = { mode: "dark" };

function normalizeThemeMode(raw: unknown): ThemeMode | null {
  return raw === "light" || raw === "dark" || raw === "system" ? raw : null;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: "dark",
  resolvedMode: "dark",
  colors: DARK_COLORS,
  isDark: true,
  setMode: () => {},
  toggleTheme: () => {},
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(memoryThemeFallback.mode);
  const [systemScheme, setSystemScheme] = useState<ResolvedThemeMode>("dark");
  const modeRef = useRef<ThemeMode>(mode);
  modeRef.current = mode;

  useEffect(() => {
    void import("react-native")
      .then((rn) => {
        rn.Appearance?.setColorScheme?.(mode === "system" ? "unspecified" : mode);
      })
      .catch(() => {});
  }, [mode]);

  useEffect(() => {
    let active = true;
    let sub: { remove: () => void } | null = null;
    void SecureStore.getItemAsync(THEME_STORAGE_KEY)
      .then((stored) => {
        if (!active) return;
        const parsed = normalizeThemeMode(stored);
        if (parsed) {
          memoryThemeFallback.mode = parsed;
          setModeState(parsed);
        }
      })
      .catch(() => {});
    // Lazy dynamic import keeps theme.ts safe to import directly inside Node unit tests.
    void import("react-native")
      .then((rn) => {
        if (!active || !rn.Appearance) return;
        const cur = rn.Appearance.getColorScheme?.();
        if (cur === "light" || cur === "dark") setSystemScheme(cur);
        sub =
          rn.Appearance.addChangeListener?.(({ colorScheme }) => {
            if (
              active &&
              modeRef.current === "system" &&
              (colorScheme === "light" || colorScheme === "dark")
            ) {
              setSystemScheme(colorScheme);
            }
          }) ?? null;
      })
      .catch(() => {});
    return () => {
      active = false;
      sub?.remove();
    };
  }, []);

  const setMode = useCallback((next: ThemeMode) => {
    const safe = normalizeThemeMode(next) ?? "dark";
    memoryThemeFallback.mode = safe;
    setModeState(safe);
    void SecureStore.setItemAsync(THEME_STORAGE_KEY, safe).catch(() => {});
  }, []);

  const toggleTheme = useCallback(() => {
    setModeState((prev) => {
      const effective = prev === "system" ? systemScheme : prev;
      const next: ThemeMode = effective === "dark" ? "light" : "dark";
      memoryThemeFallback.mode = next;
      void SecureStore.setItemAsync(THEME_STORAGE_KEY, next).catch(() => {});
      return next;
    });
  }, [systemScheme]);

  const resolvedMode: ResolvedThemeMode = mode === "system" ? systemScheme : mode;

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      resolvedMode,
      colors: getThemePalette(resolvedMode),
      isDark: resolvedMode === "dark",
      setMode,
      toggleTheme,
    }),
    [mode, resolvedMode, setMode, toggleTheme],
  );

  return createElement(ThemeContext.Provider, { value }, children);
}

export function useAppTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

const AVATAR_COLORS = [
  "#335C85",
  "#2D6A65",
  "#4C568B",
  "#8B524A",
  "#826438",
  "#684E79",
  "#3D6B53",
] as const;

function hashStringFnv1a(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  }
  return hash >>> 0;
}

export function getAvatarColor(name: string): string {
  const index = hashStringFnv1a(name || "default") % AVATAR_COLORS.length;
  return AVATAR_COLORS[index] ?? AVATAR_COLORS[0];
}

export function getInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length >= 2) {
    const pair =
      `${Array.from(words[0] ?? "")[0] ?? ""}${Array.from(words[1] ?? "")[0] ?? ""}`.toUpperCase();
    return pair || "?";
  }
  return (
    Array.from(words[0] ?? "")
      .slice(0, 2)
      .join("")
      .toUpperCase() || "?"
  );
}

export function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export function formatShortDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}
