import { type ParsedAppLink, parseAppLink, parseGroupInvitePath } from "@lsm/shared/client";
import {
  type ContextMenuParams,
  clipboard,
  Menu,
  type MenuItemConstructorOptions,
  shell,
  type WebContents,
} from "electron";

const MAX_SPELLING_SUGGESTIONS = 5;

/**
 * Validates a link before handing it to `shell.openExternal` or in-app invite routing.
 * Allows only `http:` / `https:` (with `//` and non-empty hostname) and `mailto:`.
 */
export function parseAllowedExternalUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol === "http:" || url.protocol === "https:") {
      if (!/^https?:\/\/[^/\s]/i.test(trimmed)) return null;
      return url.hostname.length > 0 ? url : null;
    }
    if (url.protocol === "mailto:") {
      return url.pathname.trim().length > 0 ? url : null;
    }
    return null;
  } catch {
    return null;
  }
}

/** Extracts the invite code when `linkURL` is a same-origin `/join/:code` or `/group-invite/:code` link. */
export function extractInAppInviteCode(linkURL: string, pageURL?: string): string | null {
  if (!linkURL || !pageURL) return null;
  const target = parseAllowedExternalUrl(linkURL);
  if (!target || (target.protocol !== "http:" && target.protocol !== "https:")) return null;
  try {
    const current = new URL(pageURL);
    if (target.origin !== current.origin) return null;
    return parseGroupInvitePath(target.pathname);
  } catch {
    return null;
  }
}

/** True when `linkURL` is a same-origin `/join/:code` (or `/group-invite/:code`) in-app invite. */
export function isInAppInviteUrl(linkURL: string, pageURL?: string): boolean {
  return Boolean(extractInAppInviteCode(linkURL, pageURL));
}

type EditFlags = Pick<
  ContextMenuParams["editFlags"],
  "canUndo" | "canRedo" | "canCut" | "canCopy" | "canPaste" | "canSelectAll"
>;

export interface ContextMenuSnapshot {
  isEditable: boolean;
  linkURL: string;
  pageURL?: string;
  selectionText: string;
  editFlags: EditFlags;
  misspelledWord: string;
  dictionarySuggestions: readonly string[];
  mediaType: ContextMenuParams["mediaType"];
  x: number;
  y: number;
}

/** Extracts a same-origin or `lsmcomms://` app link for in-place routing. */
function extractInAppLink(linkURL: string, pageURL?: string): ParsedAppLink | null {
  if (!linkURL) return null;
  if (/^lsmcomms:\/\//i.test(linkURL.trim())) return parseAppLink(linkURL);
  if (!pageURL) return null;
  const target = parseAllowedExternalUrl(linkURL);
  if (!target || (target.protocol !== "http:" && target.protocol !== "https:")) return null;
  try {
    const current = new URL(pageURL);
    return parseAppLink(target.href, [current.origin]);
  } catch {
    return null;
  }
}

export interface ContextMenuActions {
  openExternal: (url: string) => void;
  /** Opens a same-origin group invite code in-place via IPC without reloading the window. */
  openInApp?: (code: string) => void;
  /** Opens any same-origin or `lsmcomms://` app link in-place via IPC without reloading. */
  openAppLink?: (link: ParsedAppLink) => void;
  writeClipboard: (text: string) => void;
  replaceMisspelling: (word: string) => void;
  copyImageAt: (x: number, y: number) => void;
}

type Section = MenuItemConstructorOptions[];

function spellingSection(snapshot: ContextMenuSnapshot, actions: ContextMenuActions): Section {
  if (!snapshot.isEditable || !snapshot.misspelledWord) return [];
  const suggestions = snapshot.dictionarySuggestions.slice(0, MAX_SPELLING_SUGGESTIONS);
  if (suggestions.length === 0) return [{ label: "Нет вариантов исправления", enabled: false }];
  return suggestions.map((word) => ({
    label: word,
    click: () => actions.replaceMisspelling(word),
  }));
}

function editableSection({ editFlags }: ContextMenuSnapshot): Section {
  return [
    { role: "undo", label: "Отменить", enabled: editFlags.canUndo },
    { role: "redo", label: "Повторить", enabled: editFlags.canRedo },
    { type: "separator" },
    { role: "cut", label: "Вырезать", enabled: editFlags.canCut },
    { role: "copy", label: "Копировать", enabled: editFlags.canCopy },
    { role: "paste", label: "Вставить", enabled: editFlags.canPaste },
    { type: "separator" },
    { role: "selectAll", label: "Выделить всё", enabled: editFlags.canSelectAll },
  ];
}

function linkSection(
  { linkURL, pageURL }: ContextMenuSnapshot,
  actions: ContextMenuActions,
): Section {
  if (!linkURL) return [];
  const parsed = parseAllowedExternalUrl(linkURL);
  const inApp = extractInAppLink(linkURL, pageURL);
  return [
    {
      label: "Открыть ссылку",
      enabled: Boolean(parsed || inApp),
      // Defense-in-depth: re-check at click time so a stale/forged item can never open file:// etc.
      click: () => {
        const inviteCode = extractInAppInviteCode(linkURL, pageURL);
        if (actions.openInApp && inviteCode) {
          actions.openInApp(inviteCode);
          return;
        }
        const appLink = extractInAppLink(linkURL, pageURL);
        if (actions.openAppLink && appLink) {
          actions.openAppLink(appLink);
          return;
        }
        const safeUrl = parseAllowedExternalUrl(linkURL);
        if (safeUrl) actions.openExternal(safeUrl.href);
      },
    },
    { label: "Копировать ссылку", click: () => actions.writeClipboard(linkURL) },
  ];
}

function imageSection(snapshot: ContextMenuSnapshot, actions: ContextMenuActions): Section {
  if (snapshot.mediaType !== "image") return [];
  return [
    {
      label: "Копировать изображение",
      click: () => actions.copyImageAt(snapshot.x, snapshot.y),
    },
  ];
}

/** Read-only selection: copy only. "Select all" here would select the whole app DOM. */
function selectionSection(
  { selectionText }: ContextMenuSnapshot,
  actions: ContextMenuActions,
): Section {
  if (selectionText.trim().length === 0) return [];
  return [{ label: "Копировать", click: () => actions.writeClipboard(selectionText) }];
}

function joinSections(sections: Section[]): Section {
  const filled = sections.filter((s) => s.length > 0);
  return filled.flatMap((s, i) => (i === 0 ? s : [{ type: "separator" as const }, ...s]));
}

/**
 * Native fallback menu for text fields (with spellcheck suggestions), links, images and plain
 * selections. Returns an empty list for everything else so React-rendered right-click menus
 * (message bubbles, conversation rows) are never doubled by a native popup.
 */
export function buildContextMenuTemplate(
  snapshot: ContextMenuSnapshot,
  actions: ContextMenuActions,
): MenuItemConstructorOptions[] {
  if (snapshot.isEditable) {
    return joinSections([spellingSection(snapshot, actions), editableSection(snapshot)]);
  }
  return joinSections([
    linkSection(snapshot, actions),
    imageSection(snapshot, actions),
    selectionSection(snapshot, actions),
  ]);
}

export function attachDesktopContextMenu(webContents: WebContents): void {
  webContents.on("context-menu", (_event, params) => {
    const template = buildContextMenuTemplate(
      { ...params, pageURL: params.pageURL || webContents.getURL() },
      {
        openExternal: (url) => {
          void shell.openExternal(url);
        },
        openInApp: (code) => {
          webContents.send("desktop:open-invite-code", code);
        },
        openAppLink: (link) => {
          webContents.send("desktop:open-app-link", link);
        },
        writeClipboard: (text) => clipboard.writeText(text),
        replaceMisspelling: (word) => webContents.replaceMisspelling(word),
        copyImageAt: (x, y) => webContents.copyImageAt(x, y),
      },
    );
    if (template.length === 0) return;
    Menu.buildFromTemplate(template).popup();
  });
}
