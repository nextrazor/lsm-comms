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
import {
  emitMediaLibraryChanged,
  emitOpenMediaLibraryItem,
  getMediaLibraryVersion,
  type MobileOpenMediaLibraryItemTarget,
  subscribeMediaLibraryChanged,
  subscribeOpenMediaLibraryItem,
} from "../src/lib/mediaLibraryEvents.js";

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

test("Mobile mediaLibraryEvents notifies save-sheet subscribers and tracks library version", () => {
  const opened: MobileOpenMediaLibraryItemTarget[] = [];
  const unsubOpen = subscribeOpenMediaLibraryItem((t) => opened.push(t));
  let changed = 0;
  const unsubChanged = subscribeMediaLibraryChanged(() => {
    changed += 1;
  });

  try {
    const v0 = getMediaLibraryVersion();
    emitOpenMediaLibraryItem({ itemId: "item-1", kind: "gif", title: "Котик" });
    emitMediaLibraryChanged();
    assert.deepEqual(opened, [{ itemId: "item-1", kind: "gif", title: "Котик" }]);
    assert.equal(changed, 1);
    assert.equal(getMediaLibraryVersion(), v0 + 1);
  } finally {
    unsubOpen();
    unsubChanged();
  }
});
