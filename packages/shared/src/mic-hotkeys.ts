export interface MicHotkeysConfig {
  /** Hotkey to toggle microphone while the app window is focused (null = disabled). Default: "KeyM". */
  inApp: string | null;
  /** Separate global hotkey to toggle microphone when the app window is NOT focused (Desktop). */
  global: string | null;
}

export const DEFAULT_MIC_HOTKEYS: MicHotkeysConfig = {
  inApp: "KeyM",
  global: null,
};

export interface KeyboardEventLike {
  code?: string;
  key?: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
}

const MODIFIER_ORDER = ["Ctrl", "Alt", "Shift", "Meta"] as const;
type CanonicalModifier = (typeof MODIFIER_ORDER)[number];

const MODIFIER_ALIASES: Record<string, CanonicalModifier> = {
  ctrl: "Ctrl",
  control: "Ctrl",
  alt: "Alt",
  option: "Alt",
  shift: "Shift",
  meta: "Meta",
  cmd: "Meta",
  command: "Meta",
  super: "Meta",
  win: "Meta",
};

const MODIFIER_ONLY_CODES = new Set([
  "ControlLeft",
  "ControlRight",
  "ShiftLeft",
  "ShiftRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
  "OSLeft",
  "OSRight",
]);

const RESERVED_CODES = new Set(["Escape", "Unidentified", ""]);

const SPECIAL_KEY_LABELS: Record<string, string> = {
  Space: "Space",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Pause: "Pause",
  ScrollLock: "ScrollLock",
  CapsLock: "CapsLock",
  NumpadAdd: "Num+",
  NumpadSubtract: "Num-",
  NumpadMultiply: "Num*",
  NumpadDivide: "Num/",
  NumpadDecimal: "Num.",
};

const ELECTRON_KEY_MAP: Record<string, string> = {
  Space: "Space",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  NumpadAdd: "numadd",
  NumpadSubtract: "numsub",
  NumpadMultiply: "nummult",
  NumpadDivide: "numdiv",
  NumpadDecimal: "numdec",
};

const STANDALONE_GLOBAL_CODES = new Set(["Pause", "ScrollLock"]);

function isFunctionKeyCode(code: string): boolean {
  const m = /^F(\d{1,2})$/.exec(code);
  if (!m) return false;
  const n = Number(m[1]);
  return n >= 1 && n <= 24;
}

export function isSupportedHotkeyCode(code: string): boolean {
  if (!code || RESERVED_CODES.has(code) || MODIFIER_ONLY_CODES.has(code)) return false;
  if (/^Key[A-Z]$/.test(code)) return true;
  if (/^Digit[0-9]$/.test(code)) return true;
  if (/^Numpad[0-9]$/.test(code)) return true;
  if (isFunctionKeyCode(code)) return true;
  return code in SPECIAL_KEY_LABELS;
}

function normalizeMainCode(rawToken: string): string | null {
  const token = rawToken.trim();
  if (!token) return null;
  if (isSupportedHotkeyCode(token)) return token;
  if (/^[a-zA-Z]$/.test(token)) return `Key${token.toUpperCase()}`;
  if (/^[0-9]$/.test(token)) return `Digit${token}`;
  const upperF = token.toUpperCase();
  if (isFunctionKeyCode(upperF)) return upperF;
  if (token.toLowerCase() === "space" || token === " ") return "Space";
  return null;
}

export interface ParsedMicHotkey {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  code: string;
}

export function parseMicHotkey(raw: unknown): ParsedMicHotkey | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts = trimmed
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;

  const mods = new Set<CanonicalModifier>();
  let mainCode: string | null = null;

  for (const part of parts) {
    const mod = MODIFIER_ALIASES[part.toLowerCase()];
    if (mod) {
      mods.add(mod);
      continue;
    }
    if (mainCode !== null) return null;
    const normalized = normalizeMainCode(part);
    if (!normalized) return null;
    mainCode = normalized;
  }

  if (!mainCode) return null;
  return {
    ctrl: mods.has("Ctrl"),
    alt: mods.has("Alt"),
    shift: mods.has("Shift"),
    meta: mods.has("Meta"),
    code: mainCode,
  };
}

export function serializeParsedHotkey(parsed: ParsedMicHotkey): string {
  const tokens: string[] = [];
  if (parsed.ctrl) tokens.push("Ctrl");
  if (parsed.alt) tokens.push("Alt");
  if (parsed.shift) tokens.push("Shift");
  if (parsed.meta) tokens.push("Meta");
  tokens.push(parsed.code);
  return tokens.join("+");
}

export function normalizeMicHotkey(raw: unknown): string | null {
  const parsed = parseMicHotkey(raw);
  return parsed ? serializeParsedHotkey(parsed) : null;
}

export function sanitizeMicHotkeysConfig(
  raw: Partial<MicHotkeysConfig> | null | undefined,
): MicHotkeysConfig {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_MIC_HOTKEYS };
  }
  const inApp =
    raw.inApp === undefined
      ? DEFAULT_MIC_HOTKEYS.inApp
      : raw.inApp === null || raw.inApp === ""
        ? null
        : (normalizeMicHotkey(raw.inApp) ?? DEFAULT_MIC_HOTKEYS.inApp);
  const global =
    raw.global === undefined || raw.global === null || raw.global === ""
      ? null
      : normalizeMicHotkey(raw.global);
  return { inApp, global };
}

/**
 * Global OS hotkeys should either include a non-Shift modifier (Ctrl/Alt/Meta)
 * or be a dedicated function/lock key (F1–F24, Pause, ScrollLock) so users cannot
 * accidentally hijack normal typing across the OS.
 */
export function isGlobalHotkeyValid(hotkey: string | null): boolean {
  if (!hotkey) return false;
  const parsed = parseMicHotkey(hotkey);
  if (!parsed) return false;
  if (parsed.ctrl || parsed.alt || parsed.meta) return true;
  return isFunctionKeyCode(parsed.code) || STANDALONE_GLOBAL_CODES.has(parsed.code);
}

export function hasHotkeyModifier(hotkey: string | null): boolean {
  const parsed = parseMicHotkey(hotkey);
  return Boolean(parsed && (parsed.ctrl || parsed.alt || parsed.meta));
}

export function hotkeyFromKeyboardEvent(e: KeyboardEventLike): string | null {
  const rawCode = typeof e.code === "string" && e.code ? e.code : "";
  const code =
    (rawCode && isSupportedHotkeyCode(rawCode) ? rawCode : null) ??
    (typeof e.key === "string" ? normalizeMainCode(e.key) : null);
  if (!code) return null;
  return serializeParsedHotkey({
    ctrl: Boolean(e.ctrlKey),
    alt: Boolean(e.altKey),
    shift: Boolean(e.shiftKey),
    meta: Boolean(e.metaKey),
    code,
  });
}

export function matchesMicHotkey(hotkey: string | null, e: KeyboardEventLike): boolean {
  const parsed = parseMicHotkey(hotkey);
  if (!parsed) return false;
  if (
    Boolean(e.ctrlKey) !== parsed.ctrl ||
    Boolean(e.altKey) !== parsed.alt ||
    Boolean(e.shiftKey) !== parsed.shift ||
    Boolean(e.metaKey) !== parsed.meta
  ) {
    return false;
  }
  if (typeof e.code === "string" && e.code) {
    if (e.code === parsed.code) return true;
    // If physical code is present and differs, do not fall back to key so EN/RU stays consistent
    if (isSupportedHotkeyCode(e.code)) return false;
  }
  if (typeof e.key === "string" && e.key) {
    return normalizeMainCode(e.key) === parsed.code;
  }
  return false;
}

function formatCodeLabel(code: string): string {
  if (/^Key([A-Z])$/.test(code)) return code.slice(3);
  if (/^Digit([0-9])$/.test(code)) return code.slice(5);
  if (/^Numpad([0-9])$/.test(code)) return `Num${code.slice(6)}`;
  return SPECIAL_KEY_LABELS[code] ?? code;
}

export function formatMicHotkeyLabel(hotkey: string | null, platform?: string): string {
  const parsed = parseMicHotkey(hotkey);
  if (!parsed) return "Не назначен";
  const isMac = typeof platform === "string" && /darwin|mac/i.test(platform);
  const keyLabel = formatCodeLabel(parsed.code);
  if (isMac) {
    const parts: string[] = [];
    if (parsed.ctrl) parts.push("⌃");
    if (parsed.alt) parts.push("⌥");
    if (parsed.shift) parts.push("⇧");
    if (parsed.meta) parts.push("⌘");
    parts.push(keyLabel);
    return parts.join("");
  }
  const parts: string[] = [];
  if (parsed.ctrl) parts.push("Ctrl");
  if (parsed.alt) parts.push("Alt");
  if (parsed.shift) parts.push("Shift");
  if (parsed.meta) parts.push("Win");
  parts.push(keyLabel);
  return parts.join("+");
}

export function toElectronAccelerator(hotkey: string | null, platform?: string): string | null {
  const parsed = parseMicHotkey(hotkey);
  if (!parsed) return null;
  let keyToken: string | null = null;
  if (/^Key([A-Z])$/.test(parsed.code)) keyToken = parsed.code.slice(3);
  else if (/^Digit([0-9])$/.test(parsed.code)) keyToken = parsed.code.slice(5);
  else if (/^Numpad([0-9])$/.test(parsed.code)) keyToken = `num${parsed.code.slice(6)}`;
  else if (isFunctionKeyCode(parsed.code)) keyToken = parsed.code;
  else keyToken = ELECTRON_KEY_MAP[parsed.code] ?? null;

  if (!keyToken) return null;

  const isMac = typeof platform === "string" && /darwin|mac/i.test(platform);
  const tokens: string[] = [];
  if (parsed.ctrl) tokens.push("Control");
  if (parsed.alt) tokens.push("Alt");
  if (parsed.shift) tokens.push("Shift");
  if (parsed.meta) tokens.push(isMac ? "Command" : "Super");
  tokens.push(keyToken);
  return tokens.join("+");
}
