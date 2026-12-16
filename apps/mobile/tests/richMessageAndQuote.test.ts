import assert from "node:assert/strict";
import { type ModuleHooks, registerHooks } from "node:module";
import { after, before, describe, test } from "node:test";
import {
  applyMobileRichQuickFormat,
  compileMobileRichBlocks,
} from "../src/components/chat/mobileRichEditorHelpers";

let hooks: ModuleHooks | null = null;
let captionPrefMod!: typeof import("../src/lib/captionPositionPref");
let markdownStylesMod!: typeof import("../src/components/mobileMarkdownStyles");

before(async () => {
  hooks = registerHooks({
    resolve(specifier, _context, nextResolve) {
      if (specifier === "expo-secure-store") return { url: "mock:rich-secure", shortCircuit: true };
      if (specifier === "react-native") return { url: "mock:rich-rn", shortCircuit: true };
      return nextResolve(specifier, _context);
    },
    load(url, context, nextLoad) {
      if (url === "mock:rich-secure") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source:
            "module.exports = { getItemAsync: async () => null, setItemAsync: async () => {} };",
        };
      }
      if (url === "mock:rich-rn") {
        return {
          format: "commonjs",
          shortCircuit: true,
          source:
            "module.exports = { Linking: { openURL: async () => {} }, Platform: { select: (o) => o.default ?? o.ios }, StyleSheet: { create: (s) => s } };",
        };
      }
      return nextLoad(url, context);
    },
  });
  captionPrefMod = await import("../src/lib/captionPositionPref");
  markdownStylesMod = await import("../src/components/mobileMarkdownStyles");
});

after(() => {
  hooks?.deregister();
});

describe("Mobile Rich Text Editor helpers", () => {
  test("compiles text before media into captionPosition above and interleaved blocks when text follows", () => {
    const mediaFile = {
      id: "s1",
      uri: "file:///photo.jpg",
      name: "photo.jpg",
      mimeType: "image/jpeg",
      kind: "image" as const,
      sizeBytes: 1024,
    };

    const above = compileMobileRichBlocks(
      [
        { id: "t1", kind: "text", content: "Текст сверху" },
        { id: "m1", kind: "media", files: [mediaFile], layout: "auto" },
      ],
      "mono",
      "right",
    );
    assert.equal(above.content, "Текст сверху");
    assert.deepEqual(above.formatting, {
      captionPosition: "above",
      font: "mono",
      align: "right",
    });

    const interleaved = compileMobileRichBlocks(
      [
        { id: "t1", kind: "text", content: "До фото" },
        { id: "m1", kind: "media", files: [mediaFile], layout: "stack" },
        { id: "t2", kind: "text", content: "После фото" },
      ],
      "serif",
      "center",
    );
    assert.equal(interleaved.content, "До фото\n\nПосле фото");
    assert.equal(interleaved.flatFiles.length, 1);
    assert.deepEqual(interleaved.formatting, {
      font: "serif",
      align: "center",
      blocks: [
        { type: "text", content: "До фото" },
        { type: "media", attachmentIndices: [0], layout: "stack" },
        { type: "text", content: "После фото" },
      ],
    });
  });

  test("applies Telegram formatting actions in mobile rich editor", () => {
    assert.equal(applyMobileRichQuickFormat("bold", "слово", 0, 5).text, "**слово**");
    assert.equal(applyMobileRichQuickFormat("expandable_quote", "цитата", 0, 6).text, ">> цитата");
    assert.equal(applyMobileRichQuickFormat("heading", "тема", 0, 4).text, "## тема");
    assert.equal(applyMobileRichQuickFormat("checklist", "шаг", 0, 3).text, "- [ ] шаг");
    assert.equal(applyMobileRichQuickFormat("clear", "**жирный**", 0, 10).text, "жирный");
  });

  test("persists and restores captionPosition preference in mobile storage", async () => {
    const map = new Map<string, string>();
    const store = {
      getItemAsync: async (k: string) => map.get(k) ?? null,
      setItemAsync: async (k: string, v: string) => {
        map.set(k, v);
      },
    };
    await captionPrefMod.saveCaptionPositionPref("above", store);
    assert.equal(captionPrefMod.getCachedCaptionPositionPref(), "above");
    assert.equal(await captionPrefMod.loadCaptionPositionPref(store), "above");
    await captionPrefMod.saveCaptionPositionPref("below", store);
    assert.equal(captionPrefMod.getCachedCaptionPositionPref(), "below");
    assert.equal(await captionPrefMod.loadCaptionPositionPref(store), "below");
  });

  test("markdown list and preview styles avoid flex: 1 so shrink-to-fit bubbles never collapse in Yoga", async () => {
    const { getThemePalette } = await import("../src/theme");
    const styles = markdownStylesMod.createMobileMarkdownStyles(
      getThemePalette("dark"),
      true,
      true,
    );
    // flex: 1 sets flexBasis: 0 in Yoga 3, collapsing list-only message bubbles to ~60px.
    assert.equal("flex" in styles.listItemText ? styles.listItemText.flex : undefined, undefined);
    assert.equal(styles.listItemText.flexShrink, 1);
    assert.equal("flex" in styles.previewCol ? styles.previewCol.flex : undefined, undefined);
    assert.equal(styles.previewCol.flexShrink, 1);
    assert.equal(styles.codeLang.flexShrink, 1);
  });
});
