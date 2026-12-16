import assert from "node:assert/strict";
import test from "node:test";
import {
  buildContextMenuTemplate,
  type ContextMenuSnapshot,
  extractInAppInviteCode,
  isInAppInviteUrl,
  parseAllowedExternalUrl,
} from "../src/context-menu";

const allFlags = {
  canUndo: true,
  canRedo: true,
  canCut: true,
  canCopy: true,
  canPaste: true,
  canSelectAll: true,
};

function snapshot(patch: Partial<ContextMenuSnapshot>): ContextMenuSnapshot {
  return {
    isEditable: false,
    linkURL: "",
    selectionText: "",
    editFlags: allFlags,
    misspelledWord: "",
    dictionarySuggestions: [],
    mediaType: "none",
    x: 0,
    y: 0,
    ...patch,
  };
}

function makeActions() {
  const opened: string[] = [];
  const openedInApp: string[] = [];
  const copied: string[] = [];
  const replaced: string[] = [];
  const imagesCopied: Array<[number, number]> = [];
  return {
    opened,
    openedInApp,
    copied,
    replaced,
    imagesCopied,
    actions: {
      openExternal: (url: string) => void opened.push(url),
      openInApp: (url: string) => void openedInApp.push(url),
      writeClipboard: (text: string) => void copied.push(text),
      replaceMisspelling: (word: string) => void replaced.push(word),
      copyImageAt: (x: number, y: number) => void imagesCopied.push([x, y]),
    },
  };
}

test("editable fields get undo/redo above cut/copy/paste/select-all honouring editFlags", () => {
  const { actions } = makeActions();
  const tpl = buildContextMenuTemplate(
    snapshot({
      isEditable: true,
      editFlags: { ...allFlags, canRedo: false, canCut: false, canPaste: false },
    }),
    actions,
  );
  const roles = tpl.filter((i) => i.role).map((i) => [i.role, i.enabled]);
  assert.deepEqual(roles, [
    ["undo", true],
    ["redo", false],
    ["cut", false],
    ["copy", true],
    ["paste", false],
    ["selectAll", true],
  ]);
});

test("links expose open and copy actions wired to the injected handlers", () => {
  const { actions, opened, copied } = makeActions();
  const tpl = buildContextMenuTemplate(snapshot({ linkURL: "https://example.test/a" }), actions);
  assert.deepEqual(
    tpl.map((i) => i.label),
    ["Открыть ссылку", "Копировать ссылку"],
  );
  tpl[0]?.click?.({} as never, undefined, {} as never);
  tpl[1]?.click?.({} as never, undefined, {} as never);
  assert.deepEqual(opened, ["https://example.test/a"]);
  assert.deepEqual(copied, ["https://example.test/a"]);
});

test("non-http and malformed link URLs are disabled and re-guarded at click time", () => {
  for (const bad of [
    "file:///etc/passwd",
    "javascript:alert(1)",
    "http:foo",
    "https:bar",
    "http:///missing-host",
    "mailto:",
  ]) {
    assert.equal(parseAllowedExternalUrl(bad), null, `expected rejection for ${bad}`);
    const { actions, opened, openedInApp, copied } = makeActions();
    const tpl = buildContextMenuTemplate(snapshot({ linkURL: bad }), actions);
    assert.equal(tpl[0]?.enabled, false, `menu item must be disabled for ${bad}`);
    tpl[0]?.click?.({} as never, undefined, {} as never);
    assert.deepEqual(opened, []);
    assert.deepEqual(openedInApp, []);
    tpl[1]?.click?.({} as never, undefined, {} as never);
    assert.deepEqual(copied, [bad]);
  }
  assert.equal(parseAllowedExternalUrl("https://example.test/a")?.hostname, "example.test");
  assert.equal(parseAllowedExternalUrl("http://example.test:8080/x")?.protocol, "http:");
  assert.equal(parseAllowedExternalUrl("mailto:user@example.test")?.protocol, "mailto:");
});

test("plain read-only selection offers copy only, never app-wide select-all", () => {
  const { actions, copied } = makeActions();
  const tpl = buildContextMenuTemplate(snapshot({ selectionText: "  hello " }), actions);
  assert.deepEqual(
    tpl.map((i) => i.label),
    ["Копировать"],
  );
  assert.equal(
    tpl.some((i) => i.role === "selectAll"),
    false,
  );
  tpl[0]?.click?.({} as never, undefined, {} as never);
  assert.deepEqual(copied, ["  hello "]);
});

test("misspelled word in an editable field puts top-5 suggestions above edit actions", () => {
  const { actions, replaced } = makeActions();
  const tpl = buildContextMenuTemplate(
    snapshot({
      isEditable: true,
      misspelledWord: "превет",
      dictionarySuggestions: ["привет", "привет!", "пре вет", "прев ет", "превент", "прелест"],
    }),
    actions,
  );
  assert.deepEqual(
    tpl.slice(0, 6).map((i) => i.label ?? i.type),
    ["привет", "привет!", "пре вет", "прев ет", "превент", "separator"],
  );
  assert.equal(tpl[6]?.role, "undo");
  tpl[1]?.click?.({} as never, undefined, {} as never);
  assert.deepEqual(replaced, ["привет!"]);
});

test("misspelled word without suggestions shows a disabled hint, never in read-only text", () => {
  const { actions } = makeActions();
  const editable = buildContextMenuTemplate(
    snapshot({ isEditable: true, misspelledWord: "qwzx" }),
    actions,
  );
  assert.deepEqual(
    [editable[0]?.label, editable[0]?.enabled],
    ["Нет вариантов исправления", false],
  );
  const readOnly = buildContextMenuTemplate(
    snapshot({ misspelledWord: "qwzx", dictionarySuggestions: ["quiz"] }),
    actions,
  );
  assert.deepEqual(readOnly, []);
});

test("images offer copy-image at the click coordinates", () => {
  const { actions, imagesCopied } = makeActions();
  const tpl = buildContextMenuTemplate(snapshot({ mediaType: "image", x: 120, y: 48 }), actions);
  assert.deepEqual(
    tpl.map((i) => i.label),
    ["Копировать изображение"],
  );
  tpl[0]?.click?.({} as never, undefined, {} as never);
  assert.deepEqual(imagesCopied, [[120, 48]]);
});

test("linked image combines link and image sections with a separator", () => {
  const { actions } = makeActions();
  const tpl = buildContextMenuTemplate(
    snapshot({ mediaType: "image", linkURL: "mailto:a@b.test" }),
    actions,
  );
  assert.deepEqual(
    tpl.map((i) => i.label ?? i.type),
    ["Открыть ссылку", "Копировать ссылку", "separator", "Копировать изображение"],
  );
  assert.equal(tpl[0]?.enabled, true);
});

test("empty area and whitespace-only selection yield no native menu", () => {
  const { actions } = makeActions();
  assert.deepEqual(buildContextMenuTemplate(snapshot({}), actions), []);
  assert.deepEqual(buildContextMenuTemplate(snapshot({ selectionText: " \n " }), actions), []);
  assert.deepEqual(buildContextMenuTemplate(snapshot({ mediaType: "video" }), actions), []);
});

test("isInAppInviteUrl matches only same-origin /join and /group-invite links", () => {
  const appUrl = "https://comms.example/chats/c1";
  assert.equal(isInAppInviteUrl("https://comms.example/join/AbC_12-x", appUrl), true);
  assert.equal(isInAppInviteUrl("https://comms.example/group-invite/AbC_12-x/", appUrl), true);
  assert.equal(isInAppInviteUrl("https://evil.example/join/AbC_12-x", appUrl), false);
  assert.equal(isInAppInviteUrl("https://comms.example/chats/c2", appUrl), false);
  assert.equal(isInAppInviteUrl("https://comms.example/join/short", appUrl), false);
  assert.equal(isInAppInviteUrl("file:///join/AbC_12-x", appUrl), false);
  assert.equal(isInAppInviteUrl("https://comms.example/join/AbC_12-x"), false);
});

test("same-origin invite links pass the extracted invite code to openInApp while external URLs use shell.openExternal", () => {
  const { actions, opened, openedInApp } = makeActions();
  assert.equal(
    extractInAppInviteCode("https://comms.example/join/AbC_12-x", "https://comms.example/chats/g1"),
    "AbC_12-x",
  );
  assert.equal(
    extractInAppInviteCode("http:join/AbC_12-x", "https://comms.example/chats/g1"),
    null,
  );

  const inAppTpl = buildContextMenuTemplate(
    snapshot({
      linkURL: "https://comms.example/join/AbC_12-x",
      pageURL: "https://comms.example/chats/g1",
    }),
    actions,
  );
  inAppTpl[0]?.click?.({} as never, undefined, {} as never);
  assert.deepEqual(openedInApp, ["AbC_12-x"]);
  assert.deepEqual(opened, []);

  const crossOriginTpl = buildContextMenuTemplate(
    snapshot({
      linkURL: "https://other.example/join/AbC_12-x",
      pageURL: "https://comms.example/chats/g1",
    }),
    actions,
  );
  crossOriginTpl[0]?.click?.({} as never, undefined, {} as never);
  assert.deepEqual(opened, ["https://other.example/join/AbC_12-x"]);
  assert.deepEqual(openedInApp, ["AbC_12-x"]);
});
