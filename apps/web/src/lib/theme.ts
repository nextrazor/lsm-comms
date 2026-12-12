import { useCallback, useEffect, useRef, useState } from "react";
import { getDesktopBridge } from "./desktopBridge";

export type ThemeMode = "dark" | "light";
const THEME_STORAGE_KEY = "lsm_theme";
const themeListeners = new Set<(theme: ThemeMode) => void>();
const normalizeTheme = (value: unknown): ThemeMode | null =>
  value === "light" || value === "dark" ? value : null;

function getInitialTheme(): ThemeMode {
  if (typeof window === "undefined") return "dark";
  try {
    return normalizeTheme(window.localStorage.getItem(THEME_STORAGE_KEY)) ?? "dark";
  } catch {
    return "dark";
  }
}

function syncDomTheme(theme: ThemeMode): void {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }
  try {
    getDesktopBridge()?.setTheme?.(theme);
  } catch {
    /* ignore */
  }
}

function applyTheme(theme: ThemeMode): void {
  const safe = normalizeTheme(theme) ?? "dark";
  syncDomTheme(safe);
  try {
    if (typeof window !== "undefined") window.localStorage.setItem(THEME_STORAGE_KEY, safe);
  } catch {
    /* ignore */
  }
  for (const fn of themeListeners) fn(safe);
}

export function useTheme(): {
  theme: ThemeMode;
  setTheme: (next: ThemeMode | ((prev: ThemeMode) => ThemeMode)) => void;
  toggleTheme: () => void;
} {
  const [theme, setThemeState] = useState<ThemeMode>(() => getInitialTheme());
  const themeRef = useRef<ThemeMode>(theme);
  themeRef.current = theme;

  useEffect(() => {
    syncDomTheme(theme);
  }, [theme]);
  useEffect(() => {
    const onInternal = (next: ThemeMode) => {
      themeRef.current = next;
      setThemeState((p) => (p === next ? p : next));
    };
    themeListeners.add(onInternal);
    const onStorage = (e: StorageEvent) => {
      if (e.key !== THEME_STORAGE_KEY) return;
      const next = normalizeTheme(e.newValue) ?? "dark";
      themeRef.current = next;
      syncDomTheme(next);
      setThemeState(next);
    };
    window?.addEventListener("storage", onStorage);
    return () => {
      themeListeners.delete(onInternal);
      window?.removeEventListener("storage", onStorage);
    };
  }, []);

  const setTheme = useCallback((next: ThemeMode | ((prev: ThemeMode) => ThemeMode)) => {
    const resolved = typeof next === "function" ? next(themeRef.current) : next;
    const safe = normalizeTheme(resolved) ?? "dark";
    themeRef.current = safe;
    applyTheme(safe);
  }, []);
  const toggleTheme = useCallback(() => {
    setTheme((p) => (p === "dark" ? "light" : "dark"));
  }, [setTheme]);
  return { theme, setTheme, toggleTheme };
}
