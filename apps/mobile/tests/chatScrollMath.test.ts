import assert from "node:assert/strict";
import test from "node:test";
import {
  computeInvertedFeedScrollMetrics,
  toInvertedIndex,
} from "../src/components/chat/chatScrollMath.ts";

test("toInvertedIndex maps chronological message indices to inverted FlatList indices", () => {
  assert.equal(toInvertedIndex(0, 0), -1);
  assert.equal(toInvertedIndex(-1, 10), -1);
  assert.equal(toInvertedIndex(10, 10), -1);
  // Newest message (last chronologically) is at index 0 (bottom of inverted FlatList)
  assert.equal(toInvertedIndex(59, 60), 0);
  // Oldest message (first chronologically) is at index 59 (top of inverted FlatList)
  assert.equal(toInvertedIndex(0, 60), 59);
  assert.equal(toInvertedIndex(25, 60), 34);
});

test("computeInvertedFeedScrollMetrics opens at bottom with button hidden and shows button when scrolled up", () => {
  const initial = computeInvertedFeedScrollMetrics({
    contentOffsetY: 0,
    contentHeight: 4200,
    viewportHeight: 700,
    hasMoreNewer: false,
    hasMoreOlder: true,
    loadingOlder: false,
    loadingNewer: false,
    suppressAutoScroll: false,
  });
  assert.equal(initial.distBottom, 0);
  assert.equal(initial.nearBottom, true);
  assert.equal(initial.showScrollBottom, false);
  assert.equal(initial.shouldLoadOlder, false);
  assert.equal(initial.shouldLoadNewer, false);

  const minorScroll = computeInvertedFeedScrollMetrics({
    contentOffsetY: 160,
    contentHeight: 4200,
    viewportHeight: 700,
    hasMoreNewer: false,
    hasMoreOlder: true,
    loadingOlder: false,
    loadingNewer: false,
    suppressAutoScroll: false,
  });
  assert.equal(minorScroll.showScrollBottom, false);

  const scrolledUp = computeInvertedFeedScrollMetrics({
    contentOffsetY: 260,
    contentHeight: 4200,
    viewportHeight: 700,
    hasMoreNewer: false,
    hasMoreOlder: true,
    loadingOlder: false,
    loadingNewer: false,
    suppressAutoScroll: false,
  });
  assert.equal(scrolledUp.distBottom, 260);
  assert.equal(scrolledUp.nearBottom, false);
  assert.equal(scrolledUp.showScrollBottom, true);
  assert.equal(scrolledUp.shouldLoadOlder, false);

  // Near the top of history triggers loadOlder
  const nearTop = computeInvertedFeedScrollMetrics({
    contentOffsetY: 3400,
    contentHeight: 4200,
    viewportHeight: 700,
    hasMoreNewer: false,
    hasMoreOlder: true,
    loadingOlder: false,
    loadingNewer: false,
    suppressAutoScroll: false,
  });
  assert.equal(nearTop.distTop, 100);
  assert.equal(nearTop.shouldLoadOlder, true);
  assert.equal(nearTop.showScrollBottom, true);

  // Detached jump slice (hasMoreNewer) keeps scroll-to-bottom button visible even at offset 0
  const detached = computeInvertedFeedScrollMetrics({
    contentOffsetY: 20,
    contentHeight: 3000,
    viewportHeight: 700,
    hasMoreNewer: true,
    hasMoreOlder: true,
    loadingOlder: false,
    loadingNewer: false,
    suppressAutoScroll: false,
  });
  assert.equal(detached.nearBottom, false);
  assert.equal(detached.showScrollBottom, true);
  assert.equal(detached.shouldLoadNewer, true);
});
