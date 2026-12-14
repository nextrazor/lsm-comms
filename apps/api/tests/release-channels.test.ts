import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  decryptFeedToken,
  encryptFeedToken,
  isValidImageMagic,
} from "../src/services/release-channels.js";

describe("api release-channels token encryption and image magic validation", () => {
  it("encrypts and decrypts GitHub PAT symmetrically without returning plaintext", () => {
    const raw = "fixture-repo-read-token-987654321";
    const encrypted = encryptFeedToken(raw);
    assert.ok(encrypted);
    assert.notEqual(encrypted, raw);
    assert.equal(encrypted.includes(raw), false);
    assert.equal(decryptFeedToken(encrypted), raw);
  });

  it("handles empty tokens and malformed ciphertext gracefully", () => {
    assert.equal(encryptFeedToken(""), null);
    assert.equal(encryptFeedToken("   "), null);
    assert.equal(encryptFeedToken(null), null);
    assert.equal(decryptFeedToken(null), null);
    assert.equal(decryptFeedToken("not-valid-ciphertext"), null);
  });

  it("validates PNG, JPEG, and WebP magic headers and rejects spoofed buffers", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
    const webp = Buffer.from("RIFF1234WEBPdata", "ascii");
    const html = Buffer.from("<html><body>not an image</body></html>", "utf8");

    assert.equal(isValidImageMagic(png, "image/png"), true);
    assert.equal(isValidImageMagic(jpg, "image/jpeg"), true);
    assert.equal(isValidImageMagic(webp, "image/webp"), true);

    assert.equal(isValidImageMagic(png, "image/jpeg"), false);
    assert.equal(isValidImageMagic(html, "image/png"), false);
    assert.equal(isValidImageMagic(Buffer.alloc(4), "image/png"), false);
  });
});
