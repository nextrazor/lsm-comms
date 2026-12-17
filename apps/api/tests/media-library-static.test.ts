import assert from "node:assert/strict";
import test from "node:test";
import {
  BUILT_IN_GIFS,
  BUILT_IN_STICKERS,
  resolveBuiltInMediaFile,
} from "../src/lib/builtin-media.js";

test("resolveBuiltInMediaFile resolves every built-in sticker and GIF and rejects traversal", () => {
  for (const item of BUILT_IN_STICKERS) {
    const fileName = item.url.replace(/^\/stickers\//, "");
    const resolved = resolveBuiltInMediaFile("stickers", fileName);
    assert.ok(resolved, `expected sticker ${fileName} to resolve`);
    assert.equal(resolved.mimeType, "image/png");
    assert.equal(resolved.filePath.endsWith(`/${fileName}`), true);
  }

  for (const item of BUILT_IN_GIFS) {
    const fileName = item.url.replace(/^\/gifs\//, "");
    const resolved = resolveBuiltInMediaFile("gifs", fileName);
    assert.ok(resolved, `expected gif ${fileName} to resolve`);
    assert.equal(resolved.mimeType, "image/gif");
    assert.equal(resolved.filePath.endsWith(`/${fileName}`), true);
  }

  assert.equal(resolveBuiltInMediaFile("stickers", "unknown.png"), null);
  assert.equal(resolveBuiltInMediaFile("stickers", "../package.json"), null);
  assert.equal(resolveBuiltInMediaFile("stickers", "ok.png/../x"), null);
  assert.equal(resolveBuiltInMediaFile("gifs", "../package.json"), null);
  assert.equal(resolveBuiltInMediaFile("gifs", "ok.png"), null);
});
