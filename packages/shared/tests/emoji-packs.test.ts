import assert from "node:assert/strict";
import test from "node:test";
import { FULL_EMOJI_CATEGORIES } from "../src/emoji-catalog.js";
import {
  analyzeEmojiOnlyMessage,
  buildCustomSchemeUrl,
  buildWebPathForAppLink,
  CHAT_INLINE_EMOJI_PX,
  createEmojiPackSchema,
  createMediaLibraryApiMethods,
  emojiToCodepoint,
  extractFirstCustomEmojiId,
  extractMediaLibraryItemId,
  FLUENT_ANIMATED_CODEPOINTS,
  FLUENT_STATIC_CODEPOINTS,
  formatCustomEmojiToken,
  getFluentEmojiAssetUrl,
  isParsedAppLink,
  JUMBO_EMOJI_SIZES_PX,
  parseAppLink,
  parseMessageMarkdown,
  splitTextWithEmojis,
  stripMarkdownForPreview,
} from "../src/index.js";

test("Fluent Emoji manifest contains MIT 3D static and animated core assets", () => {
  assert.ok(FLUENT_STATIC_CODEPOINTS.size > 1500, "expected full static 3D Fluent set");
  assert.ok(FLUENT_ANIMATED_CODEPOINTS.size > 200, "expected core animated Fluent set");

  const thinkingAnim = getFluentEmojiAssetUrl("🤔", { animated: true });
  assert.deepEqual(thinkingAnim, {
    url: "/emojis/fluent/animated/1f914.webp?v=2",
    animated: true,
  });

  const thinkingStatic = getFluentEmojiAssetUrl("🤔", { animated: false });
  assert.deepEqual(thinkingStatic, {
    url: "/emojis/fluent/static/1f914.webp?v=2",
    animated: false,
  });

  const withBase = getFluentEmojiAssetUrl("👍", {
    animated: true,
    baseUrl: "https://chat.example.com/",
  });
  assert.equal(withBase?.url, "https://chat.example.com/emojis/fluent/animated/1f44d.webp?v=2");
  assert.equal(getFluentEmojiAssetUrl("plain"), null);

  // 4-hex padded symbols & keycaps resolve cleanly to Fluent 3D
  assert.equal(
    getFluentEmojiAssetUrl("©️", { animated: false })?.url,
    "/emojis/fluent/static/00a9.webp?v=2",
  );
  assert.equal(
    getFluentEmojiAssetUrl("0️⃣", { animated: false })?.url,
    "/emojis/fluent/static/0030-20e3.webp?v=2",
  );
});

test("catalog categories (except flags and multi-person couples) have 100% Fluent 3D coverage with zero broken draft tofu emojis", () => {
  const strictCategories = new Set([
    "smileys-emotion",
    "animals-nature",
    "food-drink",
    "travel-places",
    "activities",
    "objects",
    "symbols",
  ]);
  for (const cat of FULL_EMOJI_CATEGORIES) {
    if (!strictCategories.has(cat.id)) continue;
    for (const [emoji, label] of cat.items) {
      assert.ok(
        getFluentEmojiAssetUrl(emoji, { animated: false }),
        `Missing Fluent 3D asset for ${cat.id}: ${emoji} (${label})`,
      );
    }
  }
});

test("emojiToCodepoint normalizes VS16 and preserves ZWJ sequences", () => {
  assert.equal(emojiToCodepoint("❤️"), "2764");
  assert.equal(emojiToCodepoint("❤️‍🔥"), "2764-200d-1f525");
  assert.equal(emojiToCodepoint("🤔"), "1f914");
});

test("analyzeEmojiOnlyMessage scales 1..7 emojis progressively and falls back at 8+", () => {
  for (let count = 1; count <= 7; count += 1) {
    const content = "😱".repeat(count);
    const res = analyzeEmojiOnlyMessage(content);
    assert.equal(res.isEmojiOnly, true);
    assert.equal(res.isJumbo, true);
    assert.equal(res.count, count);
    assert.equal(res.sizePx, JUMBO_EMOJI_SIZES_PX[count - 1]);
  }

  const eight = analyzeEmojiOnlyMessage("😱".repeat(8));
  assert.equal(eight.isEmojiOnly, true);
  assert.equal(eight.isJumbo, false);
  assert.equal(eight.count, 8);
  assert.equal(eight.sizePx, CHAT_INLINE_EMOJI_PX);

  const mixedText = analyzeEmojiOnlyMessage("Привет 🤔");
  assert.equal(mixedText.isEmojiOnly, false);
  assert.equal(mixedText.isJumbo, false);

  const customId = "550e8400-e29b-41d4-a716-446655440000";
  const mixedCustom = analyzeEmojiOnlyMessage(`🤔 ${formatCustomEmojiToken(customId, "🔥")}`);
  assert.equal(mixedCustom.isEmojiOnly, true);
  assert.equal(mixedCustom.isJumbo, true);
  assert.equal(mixedCustom.count, 2);
  assert.equal(mixedCustom.sizePx, JUMBO_EMOJI_SIZES_PX[1]);
  assert.deepEqual(mixedCustom.tokens, [
    { kind: "unicode", emoji: "🤔" },
    { kind: "custom", id: customId, fallback: "🔥" },
  ]);
});

test("splitTextWithEmojis segments inline text and Unicode emojis accurately", () => {
  const segs = splitTextWithEmojis("Привет 🤔 как дела 👍!");
  assert.deepEqual(segs, [
    { kind: "text", text: "Привет " },
    { kind: "unicode", emoji: "🤔" },
    { kind: "text", text: " как дела " },
    { kind: "unicode", emoji: "👍" },
    { kind: "text", text: "!" },
  ]);
});

test("markdown parser and preview stripper handle custom emoji tokens cleanly", () => {
  const id = "550e8400-e29b-41d4-a716-446655440000";
  const msg = `Огонь ${formatCustomEmojiToken(id, "🔥")} и [bad](emoji:not-a-uuid)`;
  const blocks = parseMessageMarkdown(msg);
  assert.equal(blocks.length, 1);
  const para = blocks[0];
  assert.equal(para?.type, "paragraph");
  if (para?.type === "paragraph") {
    const customNodes = para.children.filter((n) => n.type === "custom_emoji");
    assert.equal(customNodes.length, 1);
    assert.deepEqual(customNodes[0], { type: "custom_emoji", id, fallback: "🔥" });
  }

  assert.equal(stripMarkdownForPreview(`Супер ${formatCustomEmojiToken(id, "🔥")}!`), "Супер 🔥!");
});

test("deep-links parse and build /emoji-pack/:slug and lsmcomms://emoji-pack/:slug", () => {
  const webLink = parseAppLink("https://comms.example.com/emoji-pack/team-memes-a1b2c3d4", [
    "https://comms.example.com",
  ]);
  assert.deepEqual(webLink, { kind: "emoji_pack", slug: "team-memes-a1b2c3d4" });
  assert.equal(isParsedAppLink(webLink), true);

  const foreignLink = parseAppLink("https://evil.example.com/emoji-pack/team-memes-a1b2c3d4", [
    "https://comms.example.com",
  ]);
  assert.equal(foreignLink, null);

  const customLink = parseAppLink("lsmcomms://emoji-pack/team-memes-a1b2c3d4");
  assert.deepEqual(customLink, { kind: "emoji_pack", slug: "team-memes-a1b2c3d4" });
  assert.equal(
    buildCustomSchemeUrl({ kind: "emoji_pack", slug: "team-memes-a1b2c3d4" }),
    "lsmcomms://emoji-pack/team-memes-a1b2c3d4",
  );
  assert.equal(
    buildWebPathForAppLink({ kind: "emoji_pack", slug: "team-memes-a1b2c3d4" }),
    "/emoji-pack/team-memes-a1b2c3d4",
  );
});

test("createEmojiPackSchema validates title and description bounds", () => {
  assert.equal(createEmojiPackSchema.safeParse({ title: "" }).success, false);
  assert.equal(createEmojiPackSchema.safeParse({ title: "  Команда  " }).success, true);
  assert.equal(createEmojiPackSchema.safeParse({ title: "x".repeat(61) }).success, false);
});

test("extractMediaLibraryItemId and extractFirstCustomEmojiId parse chat media references accurately", () => {
  const id = "550e8400-e29b-41d4-a716-446655440000";
  assert.equal(extractMediaLibraryItemId(`/api/v1/media-library/${id}`), id);
  assert.equal(
    extractMediaLibraryItemId(`https://comms.example.com/api/v1/media-library/${id}?token=abc`),
    id,
  );
  assert.equal(extractMediaLibraryItemId("/stickers/ok.png"), null);
  assert.equal(extractMediaLibraryItemId("/gifs/party.gif"), null);
  assert.equal(extractMediaLibraryItemId("/api/v1/media-library/not-a-uuid"), null);
  assert.equal(extractMediaLibraryItemId(null), null);

  assert.equal(extractFirstCustomEmojiId(`Привет ${formatCustomEmojiToken(id, "🔥")}!`), id);
  assert.equal(extractFirstCustomEmojiId("Обычный текст 🔥"), null);
  assert.equal(extractFirstCustomEmojiId(null), null);
});

test("createMediaLibraryApiMethods hits personal meta/save/unsave endpoints", async () => {
  const calls: Array<{ method: string; path: string }> = [];
  const methods = createMediaLibraryApiMethods({
    get: async <R>(path: string) => {
      calls.push({ method: "GET", path });
      return {} as R;
    },
    post: async <R>(path: string) => {
      calls.push({ method: "POST", path });
      return {} as R;
    },
    del: async <R>(path: string) => {
      calls.push({ method: "DELETE", path });
      return {} as R;
    },
    postForm: async <R>(path: string) => {
      calls.push({ method: "POST_FORM", path });
      return {} as R;
    },
  });

  const id = "550e8400-e29b-41d4-a716-446655440000";
  await methods.listMediaLibrary("tok");
  await methods.getMediaLibraryItemMeta("tok", id);
  await methods.saveMediaLibraryItem("tok", id);
  await methods.unsaveMediaLibraryItem("tok", id);

  assert.deepEqual(calls, [
    { method: "GET", path: "/api/v1/media-library" },
    { method: "GET", path: `/api/v1/media-library/${id}/meta` },
    { method: "POST", path: `/api/v1/media-library/${id}/save` },
    { method: "DELETE", path: `/api/v1/media-library/${id}/save` },
  ]);
});
