import assert from "node:assert/strict";
import test from "node:test";
import { computeCollageLayout, computeSingleImageDimensions } from "../src/lib/chatMediaLayout.ts";

test("computeSingleImageDimensions clamps extreme portrait and landscape ratios", () => {
  const missing = computeSingleImageDimensions(null, null, 280);
  assert.deepEqual(missing, { width: 280, height: Math.round(280 * 0.72) });

  const tall = computeSingleImageDimensions(800, 2000, 280);
  assert.equal(tall.width, Math.round(280 * 0.88));
  assert.ok(tall.height <= Math.round(280 * 1.42));

  const panorama = computeSingleImageDimensions(3000, 500, 280);
  assert.equal(panorama.width, 280);
  assert.equal(panorama.height, Math.round(280 / 1.85));
});

test("computeCollageLayout creates hole-free grids and overflow badge for 2 to 6 images", () => {
  assert.equal(computeCollageLayout(0, 280).length, 0);

  const two = computeCollageLayout(2, 280);
  assert.equal(two.length, 1);
  assert.equal(two[0]?.tiles.length, 2);
  assert.equal((two[0]?.tiles[0]?.width ?? 0) + (two[0]?.tiles[1]?.width ?? 0) + 2, 280);
  assert.equal(two[0]?.tiles[0]?.height, Math.round(139 * 0.88));

  const three = computeCollageLayout(3, 280);
  assert.equal(three.length, 2);
  assert.equal(three[0]?.tiles[0]?.width, 280);
  assert.equal(three[1]?.tiles.length, 2);

  const four = computeCollageLayout(4, 280);
  assert.equal(four.length, 2);
  assert.equal(four[0]?.tiles.length, 2);
  assert.equal(four[1]?.tiles.length, 2);

  const six = computeCollageLayout(6, 280);
  assert.equal(six.length, 2);
  assert.equal(six[0]?.tiles.length, 2);
  assert.equal(six[1]?.tiles.length, 3);
  assert.equal(six[1]?.tiles[2]?.overflowCount, 1);
});
