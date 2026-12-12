import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import * as SecureStore from "expo-secure-store";

export type ThemeMode = "dark" | "light";

export const THEME_STORAGE_KEY = "lsm_theme";

export const DARK_COLORS = {
  bg: "#0b0d11",
  chatBg: "#0c0e13",
  surface: "#11141a",
  surfaceElevated: "#171b23",
  surfaceAlt: "#1e232e",
  surfaceBorder: "rgba(255, 255, 255, 0.08)",
  rowSeparator: "rgba(255, 255, 255, 0.06)",
  primary: "#3b82f6",
  primaryDark: "#2563eb",
  primarySurface: "rgba(59, 130, 246, 0.14)",
  outgoingBubble: "#1b283d",
  outgoingText: "#f1f4f9",
  outgoingTextMuted: "rgba(241, 244, 249, 0.68)",
  incomingBubble: "#151921",
  text: "#f1f4f9",
  textMuted: "#8a94a6",
  textDim: "#5d6678",
  success: "#10b981",
  successText: "#6ee7b7",
  successSurface: "rgba(16, 185, 129, 0.15)",
  danger: "#e11d48",
  dangerText: "#fecdd3",
  dangerSurface: "rgba(225, 29, 72, 0.14)",
  dangerBorder: "rgba(225, 29, 72, 0.3)",
  warning: "#f59e0b",
  warningText: "#fcd34d",
  warningSurface: "rgba(245, 158, 11, 0.15)",
  warningBannerBg: "#78350f",
  warningBannerText: "#fef3c7",
  violet: "#3b82f6",
  violetText: "#e2e8f0",
  violetSurface: "rgba(255, 255, 255, 0.08)",
  violetBorder: "rgba(255, 255, 255, 0.14)",
  infoText: "#93c5fd",
  infoSurface: "rgba(59, 130, 246, 0.14)",
  infoBorder: "rgba(59, 130, 246, 0.3)",
  backdrop: "rgba(0, 0, 0, 0.68)",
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
  inputBg: "#151921",
  overlay: "rgba(0, 0, 0, 0.68)",
  primaryText: "#93c5fd",
  surfaceBorderStrong: "rgba(255, 255, 255, 0.16)",
  surfaceHover: "#1e232e",
  warn: "#f59e0b",
  warnSurface: "rgba(245, 158, 11, 0.15)",
  warnText: "#fcd34d",
} as const;

export type ThemePalette = {
  [K in keyof typeof DARK_COLORS]: string;
};

export const LIGHT_COLORS: ThemePalette = {
  bg: "#f5f6f8",
  chatBg: "#f7f8fa",
  surface: "#ffffff",
  surfaceElevated: "#f8f9fb",
  surfaceAlt: "#eaedf2",
  surfaceBorder: "rgba(15, 23, 42, 0.09)",
  rowSeparator: "rgba(15, 23, 42, 0.07)",
  primary: "#2563eb",
  primaryDark: "#1d4ed8",
  primarySurface: "rgba(37, 99, 235, 0.1)",
  outgoingBubble: "#e8f0fe",
  outgoingText: "#0f172a",
  outgoingTextMuted: "#475569",
  incomingBubble: "#ffffff",
  text: "#0f172a",
  textMuted: "#64748b",
  textDim: "#94a3b8",
  success: "#059669",
  successText: "#047857",
  successSurface: "rgba(5, 150, 105, 0.1)",
  danger: "#e11d48",
  dangerText: "#be123c",
  dangerSurface: "rgba(225, 29, 72, 0.09)",
  dangerBorder: "rgba(225, 29, 72, 0.25)",
  warning: "#d97706",
  warningText: "#b45309",
  warningSurface: "rgba(217, 119, 6, 0.1)",
  warningBannerBg: "#fef3c7",
  warningBannerText: "#92400e",
  violet: "#2563eb",
  violetText: "#1e293b",
  violetSurface: "rgba(15, 23, 42, 0.06)",
  violetBorder: "rgba(15, 23, 42, 0.12)",
  infoText: "#1d4ed8",
  infoSurface: "rgba(37, 99, 235, 0.1)",
  infoBorder: "rgba(37, 99, 235, 0.25)",
  backdrop: "rgba(15, 23, 42, 0.42)",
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
  inputBg: "#f1f3f6",
  overlay: "rgba(15, 23, 42, 0.42)",
  primaryText: "#1d4ed8",
  surfaceBorderStrong: "rgba(15, 23, 42, 0.18)",
  surfaceHover: "#eaedf2",
  warn: "#d97706",
  warnSurface: "rgba(217, 119, 6, 0.1)",
  warnText: "#b45309",
};

/** Backwards compatibility alias pointing to DARK_COLORS */
export const COLORS = DARK_COLORS;

export function getPalette(mode: ThemeMode): ThemePalette {
  return mode === "light" ? LIGHT_COLORS : DARK_COLORS;
}

export interface ThemeContextValue {
  mode: ThemeMode;
  colors: ThemePalette;
  isDark: boolean;
  setMode: (next: ThemeMode) => void;
  toggleTheme: () => void;
}

const memoryThemeFallback: { mode: ThemeMode } = { mode: "dark" };

function normalizeThemeMode(raw: unknown): ThemeMode | null {
  return raw === "light" || raw === "dark" ? raw : null;
}

export const ThemeContext = createContext<ThemeContextValue>({
  mode: "dark",
  colors: DARK_COLORS,
  isDark: true,
  setMode: () => {},
  toggleTheme: () => {},
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(memoryThemeFallback.mode);

  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(THEME_STORAGE_KEY)
      .then((stored) => {
        if (!active) return;
        const parsed = normalizeThemeMode(stored);
        if (parsed) {
          memoryThemeFallback.mode = parsed;
          setModeState(parsed);
        }
      })
      .catch(() => {
        // Fallback to in-memory preference
      });
    return () => {
      active = false;
    };
  }, []);

  const setMode = useCallback((next: ThemeMode) => {
    const safe = normalizeThemeMode(next) ?? "dark";
    memoryThemeFallback.mode = safe;
    setModeState(safe);
    void SecureStore.setItemAsync(THEME_STORAGE_KEY, safe).catch(() => {
      // Ignore SecureStore failure in restricted environments
    });
  }, []);

  const toggleTheme = useCallback(() => {
    setModeState((prev) => {
      const next: ThemeMode = prev === "dark" ? "light" : "dark";
      memoryThemeFallback.mode = next;
      void SecureStore.setItemAsync(THEME_STORAGE_KEY, next).catch(() => {});
      return next;
    });
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      colors: getPalette(mode),
      isDark: mode === "dark",
      setMode,
      toggleTheme,
    }),
    [mode, setMode, toggleTheme],
  );

  return createElement(ThemeContext.Provider, { value }, children);
}

export function useAppTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

const AVATAR_COLORS = [
  "#2E5B88",
  "#2B6E68",
  "#48528C",
  "#8E4F46",
  "#876536",
  "#6A4C7A",
  "#3C6E52",
];

export function getAvatarColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length]!;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

export function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
    });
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
