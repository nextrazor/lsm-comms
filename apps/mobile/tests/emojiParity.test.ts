import assert from "node:assert/strict";
import test from "node:test";
import {
  emitEmojiPacksChanged,
  getMobileEmojiContext,
  type MobileOpenEmojiPackTarget,
  setMobileEmojiContext,
  subscribeEmojiPacksChanged,
  subscribeOpenEmojiPack,
} from "../src/lib/emojiPackEvents.js";
import { registerInAppInviteRoute, routeInAppLink } from "../src/lib/inAppLinks.js";

test("Mobile emojiPackEvents stores server context and notifies pack subscribers", () => {
  setMobileEmojiContext("https://comms.example.com/", "tok-123");
  assert.deepEqual(getMobileEmojiContext(), {
    serverUrl: "https://comms.example.com",
    token: "tok-123",
  });

  let changedCount = 0;
  const unsubChanged = subscribeEmojiPacksChanged(() => {
    changedCount += 1;
  });
  emitEmojiPacksChanged();
  assert.equal(changedCount, 1);
  unsubChanged();
  emitEmojiPacksChanged();
  assert.equal(changedCount, 1);
});

test("routeInAppLink intercepts same-origin and custom-scheme emoji pack links", () => {
  const received: MobileOpenEmojiPackTarget[] = [];
  const unsubOpen = subscribeOpenEmojiPack((t) => received.push(t));
  const unsubRoute = registerInAppInviteRoute({
    serverUrl: "https://comms.example.com",
    onInvite: () => {},
  });

  try {
    assert.equal(routeInAppLink("https://comms.example.com/emoji-pack/my-pack-1234"), true);
    assert.equal(routeInAppLink("lsmcomms://emoji-pack/another-pack"), true);
    assert.equal(routeInAppLink("https://untrusted.example.org/emoji-pack/nope"), false);
    assert.deepEqual(received, [{ slug: "my-pack-1234" }, { slug: "another-pack" }]);
  } finally {
    unsubOpen();
    unsubRoute();
  }
});
